/*
 * This file controls the Kubus Studio page. It uses only a few compiler functions:
 * compile, checkAlgs, speedTest, metrics and grammar. That keeps the page separate
 * from the compiler code.
 */
// Wrapped in a function so our variables stay private and do not clash with other scripts.
(function () {
  // strict mode: turns silent mistakes into errors
  'use strict';

  // The parts from the other files: the compiler, the cube model and the example programs.
  const K = window.Kubus, Cube = window.Cube, EXAMPLES = window.KUBUS_EXAMPLES;
  // short helper: $('id') finds the page element with that id
  const $ = id => document.getElementById(id);
  // Escapes text before we put it into HTML, so a "<" typed by the user shows as text and is not run as HTML.
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // "1 move", "2 moves": picks the singular or plural word
  const plural = (n, word, many) => `${n} ${n === 1 ? word : (many || word + 's')}`;
  // the height of one line in the code editor, in pixels (must match --code-line in style.css)
  const LINE_PX = 20;

  // src = the text box you type in, hl = the coloured copy drawn behind it, gutter = the line numbers
  const src = $('source'), hl = $('highlight'), gutter = $('gutter');
  // the 3D cube on the canvas (render.js)
  const view = window.CubeView($('cubeCanvas'));
  // result = the last compile result; timer and traceTimer delay work while the user is still typing
  let result = null, timer = null, traceTimer = null;
  // Playback: steps = everything to play, cursor = the next step, playing = is it running,
  // playingLine = the line lit up now, totalMoves = how many moves there are to play
  let steps = [], cursor = 0, playing = false, playingLine = 0, totalMoves = 0;
  // traceLine = the line shown in Step by step; pinnedTrace = a line picked with a button (0 = follow the cursor)
  let traceLine = 0, pinnedTrace = 0;

  // ------------------------------------------------------------ highlighting
  // the statement keywords, coloured as keywords
  const KW = new Set(['let', 'apply', 'expect', 'reset']);
  // the state names (solved, cross, ...), coloured as states
  const STATES = new Set(K.STATES);
  // One regex that finds each kind of word for colouring. Groups:
  // 1 = // comment, 2 = capital move, 3 = lowercase word, 4 = number, 5 = the ' sign, 6 = a symbol
  const SRC_RE = /(\/\/[^\n]*)|([URFDLB]w?\d*['’]?|[MES]\d*['’]?)|([a-z_][a-z0-9_]*['’]?)|(\d+)|(['’])|([()[\],:=])/g;
  // the CSS class for a move, so each move gets the colour of its face (R red, U white, ...)
  const moveClass = t => ('URFDLB'.includes(t[0]) ? `mv-${t[0]}` : 'urfdlb'.includes(t[0]) ? `mv-${t[0].toUpperCase()}` : 'mv-other');
  // a move as a coloured piece of HTML
  const moveSpan = name => `<span class="${moveClass(name)}">${esc(name)}</span>`;
  // A row of move "chips" (small boxes). After "max" moves it shows "+N more" so huge lists stay fast.
  const moveChips = (moves, max = 80) => {
    // no moves, no row
    if (!moves.length) return '';
    // the first "max" moves as chips
    const shown = moves.slice(0, max).map(m => { const n = Cube.moveName(m); return `<span class="mchip ${moveClass(n)}">${esc(n)}</span>`; }).join('');
    return `<div class="mchips">${shown}${moves.length > max ? `<span class="mchip more">+${moves.length - max} more</span>` : ''}</div>`;
  };

  // Plain-language names for moves, used by the simple view.
  // plain names for the faces
  const FACE_PLAIN = { U: 'Top', D: 'Bottom', R: 'Right', L: 'Left', F: 'Front', B: 'Back' };
  // Describes a move in plain words, e.g. R' -> "Right ↺" with the red colour.
  function friendly(mv) {
    // n = the move as text, base = without the 2 or '
    const n = Cube.moveName(mv), base = n.replace(/[2']/g, '');
    // ×2 for a half turn, ↺ for anticlockwise, ↻ for clockwise
    const arrow = n.endsWith('2') ? '×2' : n.endsWith("'") ? '↺' : '↻';
    // grey by default (for slices and rotations)
    let word, colour = '#8b93a3';
    // an outer face
    if (FACE_PLAIN[base]) { word = FACE_PLAIN[base]; colour = Cube.COLOR[base]; }
    // a wide move (two layers)
    else if ('udlrfb'.includes(base)) { word = `${FACE_PLAIN[base.toUpperCase()]} two layers`; colour = Cube.COLOR[base.toUpperCase()]; }
    // a middle slice
    else if ('MES'.includes(base)) word = 'Middle slice';
    // x, y or z
    else word = 'Whole cube';
    // all the parts, so callers can pick what they need
    return { word, arrow, colour, notation: n, text: `${word} ${arrow}` };
  }
  // a small coloured chip for one move (used in "Your turns")
  const fchip = mv => { const f = friendly(mv); return `<span class="fchip" title="${esc(f.text)}"><i style="background:${f.colour}"></i><b>${esc(f.notation)}</b></span>`; };
  // e.g. "R' (Right ↺)", used in tooltips and messages
  const turnWords = mv => { const f = friendly(mv); return `${f.notation} (${f.text})`; };
  // the plain-language name of each state, from cube.js (e.g. "solved on the bottom two layers")
  const PLAIN_STATE = Object.fromEntries(Object.entries(Cube.CHECKS).map(([k, c]) => [k, c.plain]));

  // Colours one line of Kubus code by wrapping each word in a <span> with a CSS class.
  function highlightLine(line) {
    // out = the HTML being built, last = where the previous match ended, m = the current match
    let out = '', last = 0, m;
    // a global regex remembers where it stopped, so reset it before each line
    SRC_RE.lastIndex = 0;
    // find each word in turn
    while ((m = SRC_RE.exec(line))) {
      // copy the text between matches (spaces) as it is
      out += esc(line.slice(last, m.index));
      // the matched word, escaped
      const t = esc(m[0]);
      // a comment
      if (m[1]) out += `<span class="t-comment">${t}</span>`;
      // a capital move
      else if (m[2]) out += `<span class="${moveClass(m[2])}">${t}</span>`;
      // a lowercase word: keyword, state, lowercase move or name
      else if (m[3]) {
        // leave out a trailing ' when deciding what the word is
        const word = m[3].replace(/['’]$/, '');
        // pick its colour class
        const cls = KW.has(word) ? 't-kw' : STATES.has(word) ? 't-state' : /^[udlrfbxyz]\d*$/.test(word) ? moveClass(word) : 't-name';
        out += `<span class="${cls}">${t}</span>`;
      // a number
      } else if (m[4]) out += `<span class="t-num">${t}</span>`;
      // a ' or a symbol
      else out += `<span class="t-op">${t}</span>`;
      // continue after this match
      last = m.index + m[0].length;
    }
    // add whatever is left at the end of the line
    return out + esc(line.slice(last));
  }

  // ------------------------------------------------------------ editor
  // Which lines have an error, a warning or a passed check. Errors win over warnings, warnings over passes.
  function lineMarks() {
    // rank = which mark is more important
    const rank = { err: 3, warn: 2, pass: 1 }, map = new Map();
    // nothing compiled yet
    if (!result) return map;
    // go through every message
    for (const d of result.diagnostics) {
      // the message's kind as a CSS class (notes get no mark)
      const cls = d.severity === 'error' ? 'err' : d.severity === 'warning' ? 'warn' : d.severity === 'pass' ? 'pass' : null;
      // keep the most important mark for each line
      if (cls && rank[cls] > (rank[map.get(d.line)] || 0)) map.set(d.line, cls);
    }
    return map;
  }
  // Redraws the coloured copy of the code and the line numbers, with error and warning marks.
  function renderEditor() {
    // one entry per line
    const lines = src.value.split('\n'), marks = lineMarks();
    // one <div> per line, with the colour classes; a passed check gets no background
    hl.innerHTML = lines.map((l, i) => {
      const mk = marks.get(i + 1);
      return `<div class="${mk === 'pass' ? '' : mk || ''}">${highlightLine(l)}</div>`;
    }).join('');
    // the line numbers, with a coloured dot for errors, warnings and passes
    gutter.innerHTML = lines.map((_, i) => `<div class="${marks.get(i + 1) || ''}">${i + 1}</div>`).join('');
    // the old "playing" line highlight is gone after a redraw
    playingLine = 0;
    // keep the Step by step line marked
    markTraced(traceLine);
    // line up the copy with the text box
    syncScroll();
  }
  // The coloured copy sits behind the transparent text box, so both must scroll together.
  function syncScroll() { hl.scrollTop = src.scrollTop; hl.scrollLeft = src.scrollLeft; gutter.scrollTop = src.scrollTop; }
  // the line number the text cursor is on
  const currentLine = () => src.value.slice(0, src.selectionStart).split('\n').length;
  // show "Line N" above the editor
  function updateCursor() { $('cursorPos').textContent = `Line ${currentLine()}`; }
  // Selects a whole line in the editor (used when you click a message).
  function jumpTo(line) {
    // the lines of the program
    const lines = src.value.split('\n');
    // the character position where the line starts
    let start = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) start += lines[i].length + 1;
    // put the cursor in the editor
    src.focus();
    // select the line
    src.setSelectionRange(start, start + (lines[line - 1] || '').length);
    // scroll so the line is near the top
    src.scrollTop = Math.max(0, (line - 5) * LINE_PX);
    syncScroll(); updateCursor();
    // flash the line for a moment so it is easy to spot
    const row = hl.children[line - 1];
    if (row) { row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 900); }
  }
  // Marks the line that Step by step is explaining.
  function markTraced(line) {
    // remove the old mark
    [...hl.querySelectorAll('.traced')].forEach(el => el.classList.remove('traced'));
    // add the new one
    if (line && hl.children[line - 1]) hl.children[line - 1].classList.add('traced');
  }
  // Lights up the line that is running during playback (0 = none).
  function showLine(line) {
    // remove the old light from the code and the line number
    if (playingLine) {
      hl.children[playingLine - 1] && hl.children[playingLine - 1].classList.remove('playing');
      gutter.children[playingLine - 1] && gutter.children[playingLine - 1].classList.remove('playing');
    }
    // remember the new line
    playingLine = line;
    // 0 = no line to light up
    if (!line) return;
    // light up the code line and its line number
    hl.children[line - 1] && hl.children[line - 1].classList.add('playing');
    gutter.children[line - 1] && gutter.children[line - 1].classList.add('playing');
    // where the line is, in pixels
    const top = (line - 1) * LINE_PX;
    // if it is off screen, scroll so it can be seen
    if (top < src.scrollTop || top > src.scrollTop + src.clientHeight - 3 * LINE_PX) {
      src.scrollTop = Math.max(0, top - 4 * LINE_PX);
      syncScroll();
    }
  }

  // ------------------------------------------------------------ compile
  // Runs the compiler on the current program and updates every part of the page.
  function compileNow() {
    // run every compiler stage (kubus.js)
    result = K.compile(src.value);
    // stop any playback, because the program changed
    view.stop();
    playing = false;
    // redraw everything from the new result
    renderEditor();
    renderPipeline();
    renderMessages();
    renderMoves();
    renderTokens();
    renderAst();
    buildSteps();
    showFinal();
    renderTrace();
    renderSimple();
  }
  // Waits until the user stops typing for 180 ms before compiling, so typing stays smooth.
  // The colours are still redrawn straight away.
  function scheduleCompile() { clearTimeout(timer); renderEditor(); timer = setTimeout(compileNow, 180); }

  // Updates one stage box in the top bar: its colour (ok, warn, err) and its short text.
  function setStage(name, state, info) {
    // the button for this stage
    const el = document.querySelector(`.stage[data-stage="${name}"]`);
    // the colour comes from the CSS class
    el.className = `stage ${state}`;
    // e.g. "12 tokens" or "1 error"
    el.querySelector('.stage-info').textContent = info;
  }
  // Updates the four stage boxes in the top bar after a compile.
  function renderPipeline() {
    // c = the counts, d = every message
    const c = result.counts, d = result.diagnostics;
    // lexer: the number of errors, or the number of tokens
    setStage('lexer', c.lexer ? 'err' : 'ok', c.lexer ? plural(c.lexer, 'error') : plural(result.tokens.length, 'token'));
    // parser: the number of errors, or the number of lines it read
    setStage('parser', c.parser ? 'err' : 'ok', c.parser ? plural(c.parser, 'error') : plural(result.ast.stmts.length, 'line') + ' read');
    // checker errors and warnings
    const ce = d.filter(x => x.stage === 'checker' && x.severity === 'error').length;
    const cw = d.filter(x => x.stage === 'checker' && x.severity === 'warning').length;
    // checker: red for errors, yellow for warnings, green for none
    setStage('checker', ce ? 'err' : cw ? 'warn' : 'ok', ce ? plural(ce, 'error') : cw ? plural(cw, 'warning') : 'no mistakes');
    // optimizer: moves before -> after
    setStage('optimizer', 'ok', `${c.rawMoves} → ${c.optMoves} moves`);
    // a number badge on the Messages tab
    $('tab-msg').innerHTML = 'Messages' + (c.errors ? `<span class="count err">${c.errors}</span>` : c.warnings ? `<span class="count warn">${c.warnings}</span>` : '');
  }

  // ------------------------------------------------------------ step by step
  // Where each face goes in the flat "unfolded" picture of the cube (a cross shape): [column, row] of its corner.
  const NET_OFFSET = { U: [3, 0], L: [0, 3], F: [3, 3], R: [6, 3], B: [9, 3], D: [3, 6] };
  // NET_POS: the grid row and column of each of the 54 stickers in that picture
  const NET_POS = Cube.locations.map(l => {
    // the sticker's 3D position
    const [x, y, z] = l.pos;
    // its row and column inside its own face, as you look at that face
    const rc = { U: [z + 1, x + 1], F: [1 - y, x + 1], R: [1 - y, 1 - z], B: [1 - y, 1 - x], L: [1 - y, z + 1], D: [1 - z, x + 1] }[l.face];
    // the face's place in the picture
    const [oc, or] = NET_OFFSET[l.face];
    // +1 because CSS grid rows and columns start at 1
    return [or + rc[0] + 1, oc + rc[1] + 1];
  });
  // The cube unfolded flat, as HTML (one small coloured square per sticker).
  function netHtml(state, caption) {
    // one <i> per sticker, placed in the grid and coloured
    const cells = NET_POS.map(([r, c], i) => `<i style="grid-row:${r};grid-column:${c};background:${Cube.COLOR[Cube.FACES[state[i]]]}"></i>`).join('');
    return `<figure class="net-fig"><div class="net" role="img" aria-label="${esc(caption)}: the cube unfolded flat">${cells}</div><figcaption>${esc(caption)}</figcaption></figure>`;
  }

  // a plain word for each token kind, shown under each token in Step by step
  const TOKEN_WORD = t => (KW.has(t.kind) || STATES.has(t.kind) ? 'keyword' : t.kind === 'MOVE' ? 'move' : t.kind === 'IDENT' ? 'name'
    : t.kind === 'INT' ? 'number' : t.kind === 'PRIME' ? 'reverse' : t.kind === 'BADMOVE' ? 'not a move' : 'symbol');
  // plain names for the faces, used in move descriptions
  const FACE_WORD = { U: 'top', D: 'bottom', R: 'right', L: 'left', F: 'front', B: 'back' };

  // Describes one move in a sentence, e.g. "R2 turns the right face half a turn".
  function describeMove(name) {
    // base = the letters, suffix = the 2 and/or '
    const base = name.replace(/[\d']/g, ''), suffix = name.slice(base.length);
    // how far it turns
    const how = suffix.includes('2') ? 'half a turn' : suffix.includes("'") ? 'a quarter turn anticlockwise' : 'a quarter turn clockwise';
    // the first letter decides what kind of move it is
    const letter = base[0];
    // an outer face
    if ('URFDLB'.includes(letter) && base.length === 1) return `<code>${esc(name)}</code> turns the ${FACE_WORD[letter]} face ${how}`;
    // a wide move (two layers)
    if ('urfdlb'.includes(letter) || base.endsWith('w')) return `<code>${esc(name)}</code> turns the ${FACE_WORD[letter.toUpperCase()]} two layers ${how}`;
    // a middle slice
    if ('MES'.includes(letter)) return `<code>${esc(name)}</code> turns a middle slice ${how}`;
    // otherwise it is a whole-cube rotation
    return `<code>${esc(name)}</code> turns the whole cube ${how}`;
  }

  // Plain-language notes for the structure found in one line.
  // Returns notes for the structure (names, repeats, brackets) and for the kinds of move in a line.
  function explainNode(node, lets) {
    // notes are kept in a Map so each kind of note appears once; moves = each kind of move used
    const notes = new Map(), moves = new Set();
    // walk through the tree
    (function walk(n) {
      if (!n) return;
      switch (n.type) {
        // remember each kind of move
        case 'Move': moves.add(n.text); break;
        // a name: say where it was defined and how many moves it stands for
        case 'Ref': {
          const d = lets.get(n.name);
          notes.set('ref:' + n.name, d
            ? `<code>${esc(n.name)}</code> is a name from line ${d.line}. It stands for ${plural(d.moves.length, 'move')}.`
            : `<code>${esc(n.name)}</code> is not defined anywhere.`);
          break;
        }
        // backwards
        case 'Inverse': notes.set('inv', `A <code>'</code> after a name or brackets means <em>do it backwards</em>: reverse the order and undo every move.`); walk(n.body); break;
        // repeat
        case 'Repeat': notes.set('rep' + n.count, `<code>( )${n.count}</code> repeats what is inside ${n.count} times.`); walk(n.body); break;
        // brackets: look inside
        case 'Group': walk(n.body); break;
        // commutator
        case 'Comm': notes.set('comm', '<code>[A, B]</code> is a commutator: do A, then B, then undo A, then undo B.'); walk(n.a); walk(n.b); break;
        // conjugate
        case 'Conj': notes.set('conj', '<code>[A: B]</code> is a conjugate: do A, then B, then undo A.'); walk(n.a); walk(n.b); break;
        // a sequence: look at every part
        case 'Seq': n.items.forEach(walk); break;
      }
    })(node);
    // describe at most 4 kinds of move, so the list stays short
    const moveNotes = [...moves].slice(0, 4).map(describeMove);
    if (moves.size > 4) moveNotes.push(`…and ${moves.size - 4} more kinds of move. See the Notation tab.`);
    return { structure: [...notes.values()], moves: moveNotes };
  }

  // The cube at a given line. after = true includes that line, false stops just before it.
  function stateAt(line, after) {
    // start from solved
    let s = Cube.solved();
    // replay the timeline up to that line
    for (const ev of result.timeline) {
      // past the line: stop
      if (ev.line > line || (ev.line === line && !after)) break;
      // reset
      if (ev.type === 'reset') s = Cube.solved();
      // apply
      else if (ev.type === 'apply') s = Cube.applyAll(s, ev.opt);
    }
    return s;
  }

  // Finds the lines that use a name (for "It is used on lines ...").
  function usesOf(name) {
    // the line numbers found
    const lines = [];
    // look at every statement
    for (const s of result.ast.stmts) {
      // does this statement's tree mention the name anywhere?
      const found = (function has(n) {
        if (!n) return false;
        // found it
        if (n.type === 'Ref' && n.name === name) return true;
        // look inside sequences, groups, commutators and so on
        return (n.items || []).some(has) || ['body', 'a', 'b'].some(k => n[k] && has(n[k])) || (n.alg ? has(n.alg) : false);
      })(s.alg || null);
      // save the line
      if (found && s.line !== undefined) lines.push(s.line);
    }
    return lines;
  }

  // Builds one numbered card of the Step by step tab.
  function step(num, title, tech, body, cls) {
    return `<li class="tstep ${cls || ''}"><span class="tstep-num">${num}</span><div><h3>${title}<span>${tech}</span></h3>${body}</div></li>`;
  }

  // Fills the "Step by step" tab: explains how one line goes through every compiler stage.
  function renderTrace() {
    // every statement
    const stmts = result.ast.stmts;
    // the line to explain: the pinned one, or else the line the cursor is on
    const want = pinnedTrace || currentLine();
    // the statement on that line
    let stmt = stmts.find(s => s.line === want);
    // an extra note shown at the top
    let note = '';
    // no statement there (a blank line or a comment)
    if (!stmt) {
      // show the first apply instead (or the first statement)
      stmt = stmts.find(s => s.type === 'Apply') || stmts[0];
      // and explain why
      if (stmt) note = `<p class="trace-note">Line ${want} has no instruction (it's a note or blank), so this shows line ${stmt.line}. Click any line in the editor to see it here.</p>`;
    }
    // buttons to jump to the other lines
    const chips = stmts.filter(s => s.type !== 'Reset').map(s =>
      `<button type="button" data-trace="${s.line}" aria-current="${stmt && s.line === stmt.line}">${s.line} ${s.type.toLowerCase()}</button>`).join('');
    // the program is empty
    if (!stmt) {
      // nothing to mark
      traceLine = 0; markTraced(0);
      // show a hint
      $('view-trace').innerHTML = `<h2>Step by step</h2><div class="empty">Write a line such as <span class="mono">apply R U R' U'</span> and it will be explained here.</div>`;
      return;
    }
    // remember which line we explain, and mark it in the editor
    traceLine = stmt.line;
    markTraced(traceLine);
    // the text of the line
    const lineText = src.value.split('\n')[stmt.line - 1] || '';
    // the heading, the line itself and the line buttons
    let html = `<div class="trace-head"><h2>Step by step: how line ${stmt.line} compiles</h2>
      <div class="trace-line"><span class="ln">${stmt.line}</span>${highlightLine(lineText)}</div>
      ${note}<div class="line-chips">Other lines: ${chips}</div></div><ol class="tsteps">`;

    // Step 1 (lexer): the tokens on this line
    const toks = result.tokens.filter(t => t.line === stmt.line);
    // each token in a box, with its kind written under it
    const tokHtml = `<p>The lexer splits the line into <strong>tokens</strong>, the words of the language. Spaces and <code>//</code> notes are dropped.</p>
      <div class="tok-row">${toks.map(t => `<span class="tok"><code class="${t.kind === 'MOVE' ? moveClass(t.text) : ''}">${esc(t.text)}</code><small>${TOKEN_WORD(t)}</small></span>`).join('')}</div>`;
    // add the card
    html += step(1, 'Read the words', 'lexer', tokHtml);

    // Step 2: if the line has an error, show it and stop here
    const problems = result.diagnostics.filter(d => d.line === stmt.line && d.severity === 'error');
    if (problems.length) {
      html += step(2, 'This line has a problem', 'stopped here',
        `<ul class="explain">${problems.map(p => `<li>${esc(p.message)}</li>`).join('')}</ul><p style="margin-top:8px">Fix it on the left and the remaining steps will appear.</p>`, 'problem');
      $('view-trace').innerHTML = html + '</ol>';
      return;
    }

    // Step 2 (parser): the structure of the line and its tree
    if (stmt.type === 'Apply' || stmt.type === 'Let') {
      // plain notes about names, repeats, brackets and moves
      const ex = explainNode(stmt.alg, result.lets);
      // the notes as a list, or a sentence if there is nothing special
      const structure = ex.structure.length ? `<ul class="explain">${ex.structure.map(s => `<li>${s}</li>`).join('')}</ul>` : '<p>Just a list of moves, with no names, brackets or repeats.</p>';
      html += step(2, 'Work out the structure', 'parser',
        `<p>The parser checks the words are in a valid order and builds a <strong>tree</strong> from them.</p>${structure}
         <ul class="tree mini-tree">${algNode(stmt.alg)}</ul>`);
    }

    // Steps 3 to 5 for an apply line
    if (stmt.type === 'Apply') {
      // which apply this is (0 = the first apply line)
      const idx = result.applies.findIndex(a => a.line === stmt.line);
      // its moves before and after the optimizer
      const ap = result.applies[idx];
      // the plain notes again (for the move descriptions)
      const ex = explainNode(stmt.alg, result.lets);
      // Step 3 (expander): every name, repeat and bracket replaced by plain moves
      html += step(3, 'Expand into plain moves', 'expander',
        `<p>Names, repeats and brackets are replaced by the moves they stand for: <strong>${plural(ap.raw.length, 'move')}</strong>.</p>${moveChips(ap.raw) || '<p class="muted">No moves.</p>'}
         ${ex.moves.length ? `<ul class="explain">${ex.moves.map(m => `<li>${m}</li>`).join('')}</ul>` : ''}`);
      // Step 4 (optimizer): how many moves were removed, and why
      const saved = ap.raw.length - ap.opt.length;
      // the explanation depends on what happened
      const why = !ap.raw.length ? 'There were no moves to shorten.'
        : !ap.opt.length ? `Every move was cancelled by its reverse, so this line does nothing: <strong>${ap.raw.length} → 0 moves</strong>.`
        : saved ? `<strong>${ap.raw.length} → ${ap.opt.length} moves.</strong> ${ap.cancelled ? `${plural(ap.cancelled, 'pair')} of opposite turns cancelled out (like <code>U' U</code>). ` : ''}${ap.merged ? `${plural(ap.merged, 'pair')} of turns on the same face merged (like <code>R R</code> → <code>R2</code>).` : ''}`
        : 'Nothing to remove: every move is needed.';
      // add the card; it is green if something was saved
      html += step(4, 'Remove wasted moves', 'optimizer', `<p>${why}</p>${moveChips(ap.opt)}`, saved > 0 ? 'good' : '');
      // the cube before and after this line
      const before = stateBeforeApply(idx), after = Cube.applyAll(before, ap.opt);
      // Step 5 (evaluation): the cube before and after, plus a button to play the line
      html += step(5, 'Run it on the cube', 'evaluation',
        `<p>The moves are played on the cube. Here it is unfolded flat, before and after this line.</p>
         <div class="nets">${netHtml(before, 'Before line ' + stmt.line)}<span class="arrow" aria-hidden="true">→</span>${netHtml(after, 'After line ' + stmt.line)}</div>
         <button type="button" class="btn" data-play-apply="${idx}">Play this line on the 3D cube</button>`);
    // A let line: say what the name now means and where it is used
    } else if (stmt.type === 'Let') {
      // its entry in the symbol table
      const d = result.lets.get(stmt.name);
      // the lines that use it
      const uses = usesOf(stmt.name);
      // Step 3 (checker): the name is remembered
      html += step(3, `Remember the name ${esc(stmt.name)}`, 'checker',
        `<p><code>${esc(stmt.name)}</code> now stands for <strong>${plural(d ? d.moves.length : 0, 'move')}</strong>. Nothing happens to the cube yet.</p>${moveChips(d ? d.moves : [])}
         <p style="margin-top:8px">${uses.length ? `It is used on ${uses.length === 1 ? 'line' : 'lines'} ${uses.join(', ')}.` : 'It is not used anywhere yet, so the checker shows a warning.'}</p>`);
    // An expect line: say what it checks and whether it held
    } else if (stmt.type === 'Expect') {
      // the result of this expect from the timeline
      const ev = result.timeline.find(e => e.type === 'expect' && e.line === stmt.line);
      // a plain description of the state (with our own words for the 4 common ones)
      const what = { cross: 'the four bottom edges form a finished cross', solved: 'every face is one colour', f2l: 'the bottom two layers are finished', oll: 'the bottom two layers are finished and the top face is one colour' }[stmt.state] || Cube.CHECKS[stmt.state].label;
      // Step 2 (checker): the cube at this line and the result
      html += step(2, `Check the cube: is it ${stmt.state}?`, 'checker',
        `<p><code>expect ${stmt.state}</code> checks that ${what}, using the cube as it is at this line.</p>
         <div class="nets">${netHtml(stateAt(stmt.line, true), 'The cube at line ' + stmt.line)}</div>
         <p class="${ev && ev.pass ? 'verdict-pass' : 'verdict-fail'}">${ev && ev.pass ? 'It holds.' : 'It does not hold. See Messages for details.'}</p>`, ev && ev.pass ? 'good' : 'problem');
    // A reset line
    } else if (stmt.type === 'Reset') {
      html += step(2, 'Back to solved', 'evaluation', '<p><code>reset</code> puts the cube back to solved, so the next lines start from a fresh cube.</p>');
    }
    // show it all
    $('view-trace').innerHTML = html + '</ol>';
  }
  // Updates Step by step a short moment after the cursor moves (unless a line is pinned).
  function scheduleTrace() {
    // cancel the earlier timer
    clearTimeout(traceTimer);
    // only redraw if the cursor moved to another line
    traceTimer = setTimeout(() => { if (!pinnedTrace && currentLine() !== traceLine) renderTrace(); }, 120);
  }

  // ------------------------------------------------------------ messages
  // For each message kind: [CSS class, label shown]
  const SEV = { error: ['err', 'Error'], warning: ['warn', 'Warning'], info: ['info', 'Note'], pass: ['pass', 'OK'] };
  // Fills the "Messages" tab: every error, warning, note and passed check.
  function renderMessages() {
    // all messages
    const ds = result.diagnostics;
    // counts the messages of one kind
    const n = sev => ds.filter(d => d.severity === sev).length;
    // coloured counters at the top, e.g. "2 errors"
    const pills = [
      n('error') ? `<span class="pill err">${plural(n('error'), 'error')}</span>` : '',
      n('warning') ? `<span class="pill warn">${plural(n('warning'), 'warning')}</span>` : '',
      n('pass') ? `<span class="pill ok">${plural(n('pass'), 'check')} passed</span>` : '',
      n('info') ? `<span class="pill info">${plural(n('info'), 'note')}</span>` : ''
    ].join('');
    // the heading, the explanation and the counters
    let html = `<div class="msg-head"><div><h2>Messages</h2>
      <p class="sub">Mistakes, warnings, and the result of every <span class="mono">expect</span> check. Click one to jump to its line.</p></div>
      <div class="pills">${pills}</div></div>`;
    // one clickable row per message (clicking jumps to the line), or a hint if there are none
    html += ds.length
      ? '<ul class="messages">' + ds.map(d => {
          const [cls, label] = SEV[d.severity];
          return `<li><button type="button" class="msg ${cls}" data-line="${d.line}">
            <span class="msg-line">L${d.line}</span><span class="msg-kind">${label}</span>
            <span class="msg-text">${esc(d.message)}<span class="msg-stage">found by the ${d.stage}, line ${d.line}</span></span>
          </button></li>`;
        }).join('') + '</ul>'
      : '<div class="empty">No messages: no mistakes found. Add an <span class="mono">expect solved</span> line to check the cube.</div>';
    // show it
    $('view-msg').innerHTML = html;
  }

  // ------------------------------------------------------------ moves
  // A list of moves as coloured text, or a note if it is empty.
  const seqHtml = moves => (moves.length ? `<span class="seq">${moves.map(m => moveSpan(Cube.moveName(m))).join(' ')}</span>` : '<span class="seq none">nothing: every move cancels out</span>');
  // Fills the "Moves" tab: the moves of every apply line before and after the optimizer.
  function renderMoves() {
    // every apply line
    const a = result.applies;
    // no apply lines yet
    if (!a.length) { $('view-moves').innerHTML = '<h2>Moves</h2><div class="empty">No <span class="mono">apply</span> lines yet.</div>'; return; }
    // total moves saved
    const saved = result.counts.rawMoves - result.counts.optMoves;
    // the heading and the totals
    let html = `<h2>Moves: before and after the optimizer</h2><p class="sub">For every <span class="mono">apply</span> line: the moves you wrote, then the shorter list that actually runs. Speedcubers count moves in three ways: HTM counts each face turn once (R2 = 1), QTM counts quarter turns (R2 = 2), and STM also counts a middle slice like M as 1. Whole-cube turns (x, y, z) are not counted. Order is how many times you would repeat the line to get back to where you started.</p>
      <div class="pills" style="margin-bottom:12px"><span class="pill">${plural(result.counts.rawMoves, 'move')} written</span><span class="pill ok">${plural(result.counts.optMoves, 'move')} after optimizing</span>${saved ? `<span class="pill info">${saved} saved</span>` : ''}</div>`;
    // one card per apply line
    html += a.map((ap, i) => {
      // HTM move count (the usual speedcubing count)
      const m = K.metrics(ap.opt);
      // a card: line link, how many were removed, HTM, a play button, and both move lists
      return `<div class="apply-card">
        <div class="apply-head">
          <button type="button" class="link-btn" data-line="${ap.line}">Line ${ap.line}</button>
          <span class="grow muted">${ap.raw.length === ap.opt.length ? 'nothing removed' : `${ap.raw.length - ap.opt.length} removed`}</span>
          <span class="pill" title="Half turn metric: every face turn counts 1, a middle slice counts 2">HTM ${m.htm}</span>
          <span class="pill" title="Quarter turn metric: a half turn (like R2) counts 2">QTM ${m.qtm}</span>
          <span class="pill" title="Slice turn metric: every turn counts 1, middle slices too">STM ${m.stm}</span>
          ${ap.opt.length ? `<span class="pill" title="Repeat this line ${K.order(ap.opt)} times and the cube is back where it started">Order ${K.order(ap.opt)}</span>` : ''}
          <button type="button" class="link-btn" data-play-apply="${i}" ${ap.opt.length || ap.raw.length ? '' : 'disabled'}>Play this line</button>
          <button type="button" class="link-btn" data-copy-inverse="${i}" title="Copy the moves that undo this line" ${ap.opt.length ? '' : 'disabled'}>Copy inverse</button>
        </div>
        <div class="apply-row"><span class="label">You wrote (${ap.raw.length})</span>${seqHtml(ap.raw)}</div>
        <div class="apply-row"><span class="label">Runs (${ap.opt.length})</span>${seqHtml(ap.opt)}</div>
      </div>`;
    }).join('');
    // show it
    $('view-moves').innerHTML = html;
  }

  // ------------------------------------------------------------ tokens
  // Fills the "Tokens" tab: a table of every token (stage 1 output).
  function renderTokens() {
    // one table row per token
    const rows = result.tokens.map(t => {
      // keywords and state names are shown as KEYWORD
      const kind = KW.has(t.kind) || STATES.has(t.kind) ? 'KEYWORD' : t.kind;
      // the colour class for the kind
      const cls = kind === 'KEYWORD' ? 'keyword' : t.kind === 'INT' ? 'number' : t.kind === 'IDENT' ? 'name' : 'op';
      // moves get their face colour
      const text = t.kind === 'MOVE' ? moveSpan(t.text) : `<span class="mono">${esc(t.text)}</span>`;
      // position, kind and text
      return `<tr><td class="mono">${t.line}:${t.col}</td><td><span class="kind ${cls}">${kind}</span></td><td class="mono">${text}</td></tr>`;
    }).join('');
    // show the table with a short explanation
    $('view-tokens').innerHTML = `<h2>Tokens</h2>
      <p class="sub">Stage 1 output: ${plural(result.tokens.length, 'token')}. The lexer is a hand-built DFA that always takes the longest match, so moves written together, like <span class="mono">RUR'U'</span>, still become four tokens.</p>
      <div class="table-wrap"><table><thead><tr><th>Line:Col</th><th>Kind</th><th>Text</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  // ------------------------------------------------------------ syntax tree
  // Turns one tree node into nested HTML list items, for the Syntax tree tab.
  function algNode(n) {
    // one case for each kind of node
    switch (n.type) {
      // a sequence of one part is shown as just that part, to keep the tree small
      case 'Seq': return n.items.length === 1 ? algNode(n.items[0]) : `<li><span class="node-kw">sequence</span><span class="node-note">${plural(n.items.length, 'part')}</span><ul>${n.items.map(algNode).join('') || '<li class="muted">empty</li>'}</ul></li>`;
      // a move
      case 'Move': return `<li>${moveSpan(n.text)}</li>`;
      // a bad move (already reported by the lexer)
      case 'Bad': return '<li class="muted">(not a move)</li>';
      // a name
      case 'Ref': return `<li><span class="node-name">${esc(n.name)}</span><span class="node-note">a name from let</span></li>`;
      // ( ) group
      case 'Group': return `<li><span class="node-kw">( )</span><span class="node-note">group</span><ul>${algNode(n.body)}</ul></li>`;
      // ' backwards
      case 'Inverse': return `<li><span class="node-kw">'</span><span class="node-note">backwards</span><ul>${algNode(n.body)}</ul></li>`;
      // repeat
      case 'Repeat': return `<li><span class="node-kw">× ${n.count}</span><span class="node-note">repeat</span><ul>${algNode(n.body)}</ul></li>`;
      // [A, B] commutator
      case 'Comm': return `<li><span class="node-kw">[A, B]</span><span class="node-note">commutator: A B A' B'</span><ul>${algNode(n.a)}${algNode(n.b)}</ul></li>`;
      // [A: B] conjugate
      case 'Conj': return `<li><span class="node-kw">[A: B]</span><span class="node-note">conjugate: A B A'</span><ul>${algNode(n.a)}${algNode(n.b)}</ul></li>`;
    }
    return '';
  }
  // Fills the "Syntax tree" tab: one card per statement (stage 2 output).
  function renderAst() {
    // one card per statement
    const cards = result.ast.stmts.map(s => {
      // head = the top line of the card, body = the tree under it
      let head, body = '';
      // let: the name, then the tree of its moves
      if (s.type === 'Let') { head = `<span class="node-kw">let</span> <span class="node-name">${esc(s.name)}</span>`; body = `<ul>${algNode(s.alg)}</ul>`; }
      // apply: the tree of its moves
      else if (s.type === 'Apply') { head = '<span class="node-kw">apply</span>'; body = `<ul>${algNode(s.alg)}</ul>`; }
      // expect: the state
      else if (s.type === 'Expect') head = `<span class="node-kw">expect</span> <span class="t-state">${s.state}</span>`;
      // reset: nothing else
      else head = '<span class="node-kw">reset</span>';
      // a card for this statement
      return `<div class="tree-card"><ul class="tree"><li>${head}<span class="node-note">line ${s.line}</span>${body}</li></ul></div>`;
    }).join('');
    // show the cards
    $('view-ast').innerHTML = `<h2>Syntax tree</h2><p class="sub">Stage 2 output: the structure the recursive descent parser built, one card per line. Brackets stay as single nodes until they are expanded into moves.</p>${cards || '<div class="empty">Nothing parsed yet.</div>'}`;
  }

  // ------------------------------------------------------------ grammar
  // Fills the "Grammar" tab: the BNF rules, the FIRST and FOLLOW sets and the LL(1) check (from kubus.js).
  function renderGrammar() {
    // g = the grammar analysis; set() prints a set as "a, b, c"
    const g = K.grammar, set = s => esc([...s].join(', '));
    // one table row per rule
    const rows = g.order.map(A => `<tr><td class="mono">${A}</td><td class="set">${set(g.first[A])}</td><td class="set">${set(g.follow[A])}</td></tr>`).join('');
    // show the rules, the counters and the table
    $('view-grammar').innerHTML = `<h2>Grammar</h2>
      <p class="sub">The rules that define which programs are valid. The parse table is rebuilt from them when the page loads. No conflicts means the parser can always decide its next step from one token, which is what LL(1) means.</p>
      <div class="pills" style="margin-bottom:12px">
        <span class="pill ${g.conflicts.length ? 'err' : 'ok'}">${plural(g.conflicts.length, 'conflict')}</span>
        <span class="pill">${g.entries} table entries</span><span class="pill">${g.order.length} rules</span>
        <span class="pill">FIRST sets settled in ${g.passes} passes</span></div>
      <div class="grammar-grid"><pre class="code">${esc(g.bnf.join('\n'))}</pre>
      <div class="table-wrap"><table><thead><tr><th>Rule</th><th>FIRST</th><th>FOLLOW</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }

  // ------------------------------------------------------------ algorithm check
  // Fills the "Check algorithms" results table from the text box.
  function renderAlgCheck() {
    // check every line (kubus.js)
    const rows = K.checkAlgs($('algset').value);
    // how many pass and fail
    const ok = rows.filter(r => r.ok).length, bad = rows.length - ok;
    // one table row per line; failed lines get a red background
    const body = rows.map(r => `<tr class="${r.ok ? '' : 'bad'}">
        <td class="mono">${esc(r.name)}</td><td class="mono">${esc(r.cls || '')}</td>
        <td class="num mono">${r.htm === undefined ? '' : r.htm}</td>
        <td><span class="result ${r.ok ? 'ok' : 'bad'}">${r.ok ? 'Pass' : 'Fail'}</span></td>
        <td>${esc(r.reason)}</td>
        <td>${r.htm === undefined ? '' : `<button type="button" class="link-btn" data-show-alg="${r.line}">Show</button>`}</td></tr>`).join('');
    // the summary and the table, or a hint if the box is empty
    $('algResults').innerHTML = rows.length
      ? `<div class="summary-line"><span class="pill ok">${ok} of ${rows.length} pass</span>${bad ? `<span class="pill err">${bad} fail</span>` : ''}</div>
         <div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th class="num">Moves</th><th>Result</th><th>Why</th><th></th></tr></thead><tbody>${body}</tbody></table></div>`
      : '<div class="empty">Add lines like <span class="mono">T | PLL | R U R\' U\' R\' F R2 U\' R\' U\' R U R\' F\'</span></div>';
  }
  // Plays one algorithm from the Check algorithms box on a solved cube (the "Show" button).
  function showAlg(lineNo) {
    // the line that was clicked
    const line = $('algset').value.split('\n')[lineNo - 1] || '';
    // split it into name, class and moves
    const parts = line.replace(/\/\/.*$/, '').split('|').map(s => s.trim());
    // compile the moves as an apply line
    const r = K.compile(`apply ${parts[2] || ''}`);
    // it does not compile: do nothing
    if (!r.applies.length || r.counts.errors) return;
    // play it from a solved cube
    playMoves(Cube.solved(), r.applies[0].opt, `${parts[0]} (${parts[1]}) from a solved cube`, 0);
  }

  // ------------------------------------------------------------ playback
  // Updates the text over the cube. main = big text, move = small text, cls = colour, plain = text for the simple view.
  function setStatus(main, move, cls, plain) {
    // the status text in the code view
    const el = $('playStatus');
    el.textContent = main;
    el.className = 'status-main' + (cls ? ' ' + cls : '');
    // the move counter on the right
    $('playMove').innerHTML = move || '';
    // the status text in the simple view
    $('sStatus').textContent = plain === undefined ? '' : plain;
  }
  // Shows Play or Pause on the play buttons, depending on what is happening.
  function updateButtons() {
    // code view button
    $('btnPlay').textContent = playing ? 'Pause' : 'Play';
    // simple view button: Pause, Continue (half way) or Watch it from the start
    $('sPlay').textContent = playing ? 'Pause' : cursor > 0 && cursor < steps.length ? 'Continue' : 'Watch it from the start';
  }
  // Updates the "Solved" / "Mixed up" badge in the simple view.
  function updateBadge() {
    // how many stickers are wrong right now
    const wrong = Cube.CHECKS.solved.test(view.getState());
    const b = $('sBadge');
    // the text
    b.textContent = wrong === 0 ? 'Solved' : `Mixed up: ${wrong} of 54 stickers out of place`;
    // the "mixed" class turns the badge yellow
    b.classList.toggle('mixed', wrong !== 0);
  }

  // Builds the list of playback steps from the timeline: every move, reset and expect, in order.
  function buildSteps() {
    // start empty
    steps = [];
    // counts the moves, for "move 3 of 20"
    let k = 0;
    // the "Unoptimized" box: play every move as written instead of the optimized ones
    const asWritten = $('asWritten').checked;
    // go through the timeline
    for (const ev of result.timeline) {
      // a reset step
      if (ev.type === 'reset') steps.push({ kind: 'reset', line: ev.line });
      // an expect step (shows the result for a moment)
      else if (ev.type === 'expect') steps.push({ kind: 'expect', line: ev.line, state: ev.state, pass: ev.pass });
      // one step per move, numbered
      else (asWritten ? ev.raw : ev.opt).forEach(m => steps.push({ kind: 'move', move: m, line: ev.line, k: ++k }));
    }
    // the total number of moves
    totalMoves = k;
  }
  // Shows the cube after the whole program, with no animation (the "Skip to end" button).
  function showFinal() {
    // stop playback
    view.stop();
    playing = false;
    // the cursor is at the end
    cursor = steps.length;
    // show the final cube
    view.setState(result.finalState);
    // no line is lit up
    showLine(0);
    // the status text
    setStatus('The cube after every line has run', totalMoves ? `${plural(totalMoves, 'move')} · press Play to watch` : '');
    // update the buttons and the badge
    updateButtons();
    updateBadge();
  }
  // Turns one playback step into a job for the cube view (render.js).
  function jobFor(step, idx) {
    // a move: animate it
    if (step.kind === 'move') {
      // its name, for the status text
      const name = Cube.moveName(step.move);
      // "before" runs when the move starts, "done" when it ends
      return { type: 'move', move: step.move,
        before: () => { cursor = idx; showLine(step.line); setStatus(`Running line ${step.line}`, `move ${step.k} of ${totalMoves}<b>${esc(name)}</b>`, '', `Turn ${step.k} of ${totalMoves}: ${friendly(step.move).text}`); },
        done: () => { cursor = idx + 1; updateBadge(); } };
    }
    // a reset: jump to solved, then update the status
    if (step.kind === 'reset') return { type: 'state', state: Cube.solved(), done: () => { cursor = idx + 1; showLine(step.line); setStatus(`Line ${step.line}: reset to solved`, '', '', 'Starting again from a solved cube'); updateBadge(); } };
    // an expect: wait 800 ms while the status shows the answer
    return { type: 'wait', ms: 800,
      before: () => { showLine(step.line); setStatus(`Line ${step.line}: is the cube ${step.state}? ${step.pass ? 'Yes' : 'No'}`, '', step.pass ? 'pass' : 'fail', `Check: is the cube ${PLAIN_STATE[step.state]}? ${step.pass ? 'Yes' : 'No'}`); },
      done: () => { cursor = idx + 1; } };
  }
  // Plays the program from where the cursor is (or from the start if it is at the end).
  function play() {
    // nothing to play
    if (!steps.length) return;
    // at the end: start again from solved
    if (cursor >= steps.length) { cursor = 0; view.setState(Cube.solved()); }
    // now playing
    playing = true;
    updateButtons();
    // a job for every step that is left
    const jobs = steps.slice(cursor).map((s, j) => jobFor(s, cursor + j));
    // a last job that runs when everything is done
    jobs.push({ type: 'wait', ms: 0, done: () => { playing = false; cursor = steps.length; showLine(0); setStatus('Finished', `${plural(totalMoves, 'move')} played`, '', 'Finished'); updateButtons(); } });
    // hand them to the cube view
    view.enqueue(jobs);
  }
  // Stops playback where it is.
  function pause() { view.stop(); playing = false; updateButtons(); setStatus('Paused', 'press Play to continue', '', 'Paused'); }
  // Plays just one step (the "Next move" button). Pressing it while playing pauses instead.
  function stepOnce() {
    // playing: pause
    if (playing) { pause(); return; }
    // busy, or nothing to play
    if (view.busy() || !steps.length) return;
    // at the end: start again from solved
    if (cursor >= steps.length) { cursor = 0; view.setState(Cube.solved()); }
    // the job for the next step, and its "done" callback
    const idx = cursor, job = jobFor(steps[idx], idx), after = job.done;
    // also say "Finished" after the last step
    job.done = () => { after(); if (cursor >= steps.length) setStatus('Finished', `${plural(totalMoves, 'move')} played`, '', 'Finished'); updateButtons(); };
    // play it
    view.enqueue([job]);
  }
  // Plays a list of moves from a given cube. Used for single lines, algorithms and rewinding.
  function playMoves(fromState, moves, label, line, onDone, plainLabel) {
    // stop anything that is playing
    view.stop();
    playing = true;
    // the main playback is no longer "in the middle"
    cursor = steps.length;
    updateButtons();
    // start from the given cube
    view.setState(fromState);
    // one move job per move, with status text
    const jobs = moves.map((m, i) => ({ type: 'move', move: m,
      before: () => { if (line) showLine(line); setStatus(label, `move ${i + 1} of ${moves.length}<b>${esc(Cube.moveName(m))}</b>`, '', `${plainLabel || 'Turn'} ${i + 1} of ${moves.length}: ${friendly(m).text}`); },
      done: updateBadge }));
    // when everything is done: update the status, then call onDone if there is one
    jobs.push({ type: 'wait', ms: 0, done: () => { playing = false; cursor = steps.length; showLine(0); setStatus(label, 'finished', '', 'Finished'); updateButtons(); if (onDone) onDone(); } });
    // start
    view.enqueue(jobs);
  }
  // The cube just before the apply line with this index (0 = the first apply line).
  function stateBeforeApply(index) {
    // s = the cube, seen = how many apply lines we have passed
    let s = Cube.solved(), seen = 0;
    // replay the timeline
    for (const ev of result.timeline) {
      // reset
      if (ev.type === 'reset') s = Cube.solved();
      // reached the wanted apply: return the cube before it; otherwise do its moves
      else if (ev.type === 'apply') { if (seen === index) return s; s = Cube.applyAll(s, ev.opt); seen++; }
    }
    return s;
  }

  // ------------------------------------------------------------ tabs
  // every tab button
  const tabs = [...document.querySelectorAll('#tabs [role="tab"]')];
  // Shows one tab and hides the others. tabIndex lets the keyboard reach only the selected tab.
  function selectTab(tab) {
    // mark the chosen tab and show its panel; hide the rest
    tabs.forEach(t => { const on = t === tab; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; $(t.getAttribute('aria-controls')).hidden = !on; });
    // start the new tab at the top
    $('views').scrollTop = 0;
  }
  // set up every tab button
  tabs.forEach((t, i) => {
    // only the first tab can be reached with the Tab key at first
    t.tabIndex = i === 0 ? 0 : -1;
    // click to open
    t.addEventListener('click', () => selectTab(t));
    // left and right arrow keys move between tabs (standard for tab lists)
    t.addEventListener('keydown', e => {
      // other keys do nothing here
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      // the next tab, wrapping around at both ends
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      // open it and move the keyboard focus to it
      selectTab(next); next.focus();
    });
  });

  // ------------------------------------------------------------ guided tour
  // The tour for the simple view: each step points at one part of the page (target) and explains it.
  const TOUR_SIMPLE = [
    { target: '#simpleCubeHost', title: 'A cube you can program',
      text: "This is a Rubik's cube on screen. Drag it to look around it. The badge in the corner tells you whether it is solved." },
    { target: '#sPadCard', title: 'Turn a side',
      text: "Each button turns one side, written in real cube notation: R turns the right side clockwise as you look at it, R' turns it the other way, R2 is a half turn. You can also use the keyboard: press a letter, hold Shift for the other way." },
    { target: '#sMovesCard', title: 'Your turns',
      text: 'Every turn you make is listed here. Undo the last one, let the compiler tidy them up, or solve the cube by playing everything backwards.' },
    { target: '#sMethodCard', title: 'Solve it like a speedcuber',
      text: 'Pick a method (CFOP, Roux, ZZ or Petrus) and watch it solve the cube step by step. All four solve the same cube, so you can see which one needs the fewest turns.' },
    { target: '#sCompilerCard', title: 'What the compiler did',
      text: 'Behind the scenes, your turns are written as a tiny program. A compiler reads it, works out its structure, checks it for mistakes and removes wasted turns. This card explains each step in plain words.' },
    { target: '#sRecipesCard', title: 'Try something',
      text: 'Tap a ready-made program, like mixing up the cube or flipping every edge at once, and watch it play.' },
    { target: '#btnMode', title: 'Curious how it works?',
      text: 'Show the code to see the program behind your turns and every step the compiler takes. You can always come back to this view.' }
  ];
  // The tour for the code view. "tab" opens a tab before the step is shown.
  const TOUR_CODE = [
    { target: '#editorPane', title: 'This is a Kubus program',
      text: 'Each line is one instruction. "let" gives a sequence of moves a name, "apply" turns the cube, and "expect" checks the result. Lines starting with // are notes for people.' },
    { target: '#pipeline', title: 'The compiler, in four stages',
      text: 'Every time you type, your code goes through these stages in order: read the words, work out the structure, check for mistakes, remove wasted moves. Green means no problems. Click a stage to see what it produced.' },
    { target: '#cubePanel', title: 'The cube shows the result',
      text: 'This is the cube after the whole program has run. Press Play to watch every move from a solved cube; the line being run lights up on the left. Drag the cube to look around it.' },
    { target: '#views', tab: 'tab-trace', title: 'Step by step',
      text: 'Click any line in the editor and this tab explains how the compiler handled it: the words it read, the structure it found, the moves it expanded to, the moves it removed, and the cube before and after.' },
    { target: '#views', tab: 'tab-msg', title: 'Messages',
      text: 'Mistakes, warnings and the result of every "expect" check appear here in plain English. Click a message to jump to its line.' },
    { target: '#views', tab: 'tab-algs', title: 'Check real algorithms',
      text: 'This runs a whole list of real speedcubing algorithms and checks each one does what it promises. One of them has a deliberate typo, and the checker catches it.' },
    { target: '#example', title: 'Now try it',
      text: 'Pick another example here, or change a move on the left and watch everything update. Notation help in the top bar explains every symbol.' }
  ];
  // the tour being shown
  let TOUR = TOUR_CODE;
  // the step being shown (-1 = no tour)
  let tourAt = -1;
  // Places the dark spotlight around the target and puts the text card next to it.
  function placeTour() {
    // the step and the element it points at
    const s = TOUR[tourAt], el = document.querySelector(s.target);
    // the element is not on the page
    if (!el) return;
    // make sure it can be seen
    el.scrollIntoView({ block: 'nearest' });
    // r = where it is on the screen, pad = space around it
    const r = el.getBoundingClientRect(), pad = 6;
    // the spotlight and the card
    const spot = $('tourSpot'), card = $('tourCard');
    // move the spotlight over the element
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    // the card's size and the window's size
    const cw = card.offsetWidth, ch = card.offsetHeight, vw = innerWidth, vh = innerHeight, gap = 16;
    // where the card goes
    let left, top;
    // to the right of the element if there is room
    if (r.right + gap + cw < vw) { left = r.right + gap; top = r.top; }
    // otherwise to the left
    else if (r.left - gap - cw > 0) { left = r.left - gap - cw; top = r.top; }
    // otherwise below
    else if (r.bottom + gap + ch < vh) { left = r.left; top = r.bottom + gap; }
    // otherwise on top of the element
    else { left = r.left + 16; top = Math.max(16, r.top + 16); }
    // keep the card inside the window
    card.style.left = `${Math.max(16, Math.min(left, vw - cw - 16))}px`;
    card.style.top = `${Math.max(16, Math.min(top, vh - ch - 16))}px`;
  }
  // Shows tour step i.
  function showTourStep(i) {
    // remember the step
    tourAt = i;
    // the step's data
    const s = TOUR[i];
    // open its tab if it has one
    if (s.tab) selectTab($(s.tab));
    // fill in the card
    $('tourCount').textContent = `Step ${i + 1} of ${TOUR.length}`;
    $('tourTitle').textContent = s.title;
    $('tourText').textContent = s.text;
    // no Back on the first step
    $('tourBack').disabled = i === 0;
    // the last step says Finish
    $('tourNext').textContent = i === TOUR.length - 1 ? 'Finish' : 'Next';
    // show the tour
    $('tour').hidden = false;
    // place it
    placeTour();
    // focus Next so Enter goes to the next step
    $('tourNext').focus();
  }
  // Hides the tour, and goes back to the first tab in the code view.
  function endTour() { $('tour').hidden = true; tourAt = -1; if (mode === 'code') selectTab($('tab-trace')); }
  // Starts the tour for the view we are in.
  const startTour = () => { TOUR = mode === 'simple' ? TOUR_SIMPLE : TOUR_CODE; showTourStep(0); };
  // the three "tour" buttons on the page all start it
  $('btnTour').addEventListener('click', startTour);
  $('introTour').addEventListener('click', startTour);
  $('sTour').addEventListener('click', startTour);
  // Next (or Finish on the last step)
  $('tourNext').addEventListener('click', () => (tourAt >= TOUR.length - 1 ? endTour() : showTourStep(tourAt + 1)));
  // Back
  $('tourBack').addEventListener('click', () => tourAt > 0 && showTourStep(tourAt - 1));
  // End tour
  $('tourSkip').addEventListener('click', endTour);
  // keep the card in the right place when the window changes size
  addEventListener('resize', () => { if (tourAt >= 0) placeTour(); });
  // keyboard keys during the tour
  document.addEventListener('keydown', e => {
    // no tour running
    if (tourAt < 0) return;
    // Escape ends it, the arrows go forward and back
    if (e.key === 'Escape') endTour();
    else if (e.key === 'ArrowRight') $('tourNext').click();
    else if (e.key === 'ArrowLeft') $('tourBack').click();
  });

  // ------------------------------------------------------------ events
  // Typing: compile again (after a short pause), and stop following a pinned line
  src.addEventListener('input', () => { pinnedTrace = 0; scheduleCompile(); });
  // keep the coloured copy lined up when the text box scrolls
  src.addEventListener('scroll', syncScroll);
  // moving the cursor: update "Line N" and Step by step
  ['keyup', 'click', 'select'].forEach(ev => src.addEventListener(ev, () => { updateCursor(); pinnedTrace = 0; scheduleTrace(); }));
  // The Tab key types two spaces instead of moving focus out of the editor.
  src.addEventListener('keydown', e => {
    // only a plain Tab
    if (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      // stop the browser moving focus
      e.preventDefault();
      // insert two spaces at the cursor
      src.setRangeText('  ', src.selectionStart, src.selectionEnd, 'end');
      // compile again
      scheduleCompile();
    }
  });

  // One click handler for the whole page. It reacts to buttons drawn by the code above,
  // using their data-* attributes. This works even for HTML that is rebuilt later.
  document.addEventListener('click', e => {
    // a stage box in the top bar: open its tab
    const stage = e.target.closest('button.stage');
    if (stage) { selectTab($(stage.dataset.tab)); return; }
    // any other button with something to do
    const t = e.target.closest('[data-line], [data-play-apply], [data-copy-inverse], [data-show-alg], [data-trace]');
    // nothing to do, or the button is disabled
    if (!t || t.disabled) return;
    // a line button in Step by step: pin that line
    if (t.dataset.trace !== undefined) { pinnedTrace = parseInt(t.dataset.trace, 10); renderTrace(); return; }
    // "Play this line"
    if (t.dataset.playApply !== undefined) {
      // which apply line, and its moves
      const i = parseInt(t.dataset.playApply, 10), ap = result.applies[i];
      // play the line from the cube just before it
      playMoves(stateBeforeApply(i), $('asWritten').checked ? ap.raw : ap.opt, `Playing line ${ap.line} only`, ap.line);
          // "Copy inverse": the moves that undo this line, as text
    } else if (t.dataset.copyInverse !== undefined) {
      copyInverse(t, result.applies[parseInt(t.dataset.copyInverse, 10)]);
    // "Show" in Check algorithms
    } else if (t.dataset.showAlg !== undefined) showAlg(parseInt(t.dataset.showAlg, 10));
    // otherwise it has a line number: jump to that line
    else jumpTo(parseInt(t.dataset.line, 10));
  });

  // the playback buttons in the code view
  $('btnPlay').addEventListener('click', () => (playing ? pause() : play()));
  $('btnStep').addEventListener('click', stepOnce);
  $('btnEnd').addEventListener('click', showFinal);
  // put the camera back
  $('btnView').addEventListener('click', () => view.resetView());
  // the Notation help button opens the Notation tab
  $('btnNotation').addEventListener('click', () => selectTab($('tab-help')));
  // the Face letters box (only shown in the code view)
  $('showLabels').addEventListener('change', e => view.setLabels(mode === 'code' && e.target.checked));
  // the speed slider in the code view
  const speed = $('speed');
  // the slider goes slow -> fast, but setSpeed wants milliseconds per turn, so flip it
  const applySpeed = () => view.setSpeed(680 - parseInt(speed.value, 10));
  // the code view and simple view sliders stay in step
  speed.addEventListener('input', () => { $('sSpeed').value = speed.value; applySpeed(); });
  $('sSpeed').addEventListener('input', () => { speed.value = $('sSpeed').value; applySpeed(); });
  // the Unoptimized box: rebuild the playback steps
  $('asWritten').addEventListener('change', () => { buildSteps(); showFinal(); });

  // Hides the intro strip and remembers it (localStorage can be blocked, so errors are ignored).
  const hideIntro = () => { $('intro').hidden = true; try { localStorage.setItem('kubus-intro-hidden', '1'); } catch (err) { /* storage unavailable */ } };
  // the Hide button
  $('introClose').addEventListener('click', hideIntro);
  // keep it hidden if it was hidden on an earlier visit
  try { if (localStorage.getItem('kubus-intro-hidden') === '1') $('intro').hidden = true; } catch (err) { /* storage unavailable */ }

  // Check algorithms: check again 250 ms after the user stops typing in the box
  let algTimer = null;
  $('algset').addEventListener('input', () => { clearTimeout(algTimer); algTimer = setTimeout(renderAlgCheck, 250); });
  // The Run speed test button.
  $('btnSpeed').addEventListener('click', () => {
    // the button
    const btn = $('btnSpeed');
    // disable it while it runs
    btn.disabled = true; btn.textContent = 'Running...';
    // wait a moment first, so the browser can show "Running..." before the busy work starts
    setTimeout(() => {
      // compile 1,000, 5,000 and 10,000 random scrambles
      const rows = K.speedTest([1000, 5000, 10000]);
      // show the results as a table
      $('speedOut').innerHTML = `<div class="table-wrap"><table><thead><tr><th class="num">Scrambles</th><th class="num">Tokens</th><th class="num">Moves</th><th class="num">Time (ms)</th><th class="num">Scrambles per second</th></tr></thead><tbody>${
        rows.map(r => `<tr><td class="num mono">${r.scrambles.toLocaleString()}</td><td class="num mono">${r.tokens.toLocaleString()}</td><td class="num mono">${r.moves.toLocaleString()}</td><td class="num mono">${r.ms.toFixed(0)}</td><td class="num mono">${r.perSecond.toLocaleString()}</td></tr>`).join('')
      }</tbody></table></div><p class="sub" style="margin-top:8px">Going from 5,000 to 10,000 scrambles roughly doubles the time, which is what a linear, O(n) compiler should do. The first run is slower while the browser warms up.</p>`;
      // ready to run again
      btn.disabled = false; btn.textContent = 'Run again';
    }, 30);
  });

  // The Example menu.
  const exampleSel = $('example');
  // fill it: "Your current program" first, then the examples from examples.js
  exampleSel.innerHTML = '<option value="mine">Your current program</option>' + EXAMPLES.map(x => `<option value="${x.id}">${esc(x.label)}</option>`).join('');
  // when a different example is picked
  exampleSel.addEventListener('change', () => {
    // "Your current program": nothing to load
    if (exampleSel.value === 'mine') return;
    // load the example's program into the editor
    src.value = EXAMPLES.find(x => x.id === exampleSel.value).source;
    // cursor at the top
    src.setSelectionRange(0, 0);
    src.scrollTop = 0;
    // follow the cursor again
    pinnedTrace = 0;
    // compile it now
    compileNow();
    updateCursor();
  });

  // ------------------------------------------------------------ simple view
  // The simple view hides the code. Pressing a button edits the same Kubus
  // program that is shown in the code view. Both views use the same compiler.
  // which view is showing: 'simple' or 'code'
  let mode = 'simple';
  let lastSolve = null;   // the last method solve: { start, base, text, compare, method }
  // The face buttons: [face letter, name, centre colour]
  const PAD = [['U', 'Top', 'white'], ['F', 'Front', 'green'], ['R', 'Right', 'red'],
               ['D', 'Bottom', 'yellow'], ['B', 'Back', 'blue'], ['L', 'Left', 'orange']];
  // For each face: a tile with its letter, its name and three buttons (normal, ', 2).
  $('pad').innerHTML = PAD.map(([f, name, colour]) => `<div class="face-tile" style="--face:${Cube.COLOR[f]}">
      <span class="name"><b class="face-letter">${f}</b>${name}<small>${colour} middle</small></span>
      <div class="turns">${[f, f + "'", f + '2'].map(t => `<button type="button" data-turn="${t}">${t}</button>`).join('')}</div></div>`).join('');
  // The extra turns under "Middle slices and whole-cube turns": [letter, name, what it does]
  const MORE = [['M', 'Middle slice', 'between left and right, turns like L'], ['E', 'Equator slice', 'between top and bottom, turns like D'],
                ['S', 'Standing slice', 'between front and back, turns like F'], ['x', 'Whole cube', 'turns like R'],
                ['y', 'Whole cube', 'turns like U'], ['z', 'Whole cube', 'turns like F']];
  // one row per extra turn, with three buttons
  $('moreTurns').innerHTML = MORE.map(([f, name, sub]) => `<div class="more-row"><span>${name}<small>${sub}</small></span>
      <div class="turns">${[f, f + "'", f + '2'].map(t => `<button type="button" data-turn="${t}">${t}</button>`).join('')}</div></div>`).join('');

  // ------------------------------------------------------------ keyboard
  // Letters: the letter of the turn, Shift for the other way, 2 for a half turn.
  // csTimer style: the layout of csTimer's virtual cube (right hand I/K = R).
  // csTimer layout: key code -> the turn it does
  const CSTIMER = {
    KeyI: 'R', KeyK: "R'", KeyJ: 'U', KeyF: "U'", KeyH: 'F', KeyG: "F'", KeyD: 'L', KeyE: "L'", KeyS: 'D', KeyL: "D'",
    KeyW: 'B', KeyO: "B'", Semicolon: 'y', KeyA: "y'", KeyT: 'x', KeyY: 'x', KeyB: "x'", KeyN: "x'", KeyP: 'z', KeyQ: "z'",
    KeyU: 'r', KeyM: "r'", KeyV: 'l', KeyR: "l'", Digit5: 'M', Digit6: 'M', KeyX: "M'", Period: "M'",
    KeyC: 'u', Comma: "u'", KeyZ: 'd', Slash: "d'"
  };
  // a key code as people see it on the keyboard, e.g. KeyI -> I, Semicolon -> ;
  const KEY_LABEL = code => ({ Semicolon: ';', Period: '.', Comma: ',', Slash: '/' }[code] || code.replace(/^Key|^Digit/, ''));
  // the keyboard layout in use, remembered between visits
  let keyLayout = 'letters';
  // read the saved layout (ignore errors if storage is blocked)
  try { if (localStorage.getItem('kubus-keys') === 'cstimer') keyLayout = 'cstimer'; } catch (err) { /* ignore */ }
  // The key (or keys) that do a turn, for the button tooltips.
  function keysFor(turn) {
    // letters layout: the letter, Shift for ', "then 2" for half turns
    if (keyLayout === 'letters') {
      const base = turn.replace(/[2']/g, '');
      const key = base.toUpperCase();
      if (turn.endsWith('2')) return `${key} then 2`;
      return turn.endsWith("'") ? `Shift+${key}` : key;
    }
    // csTimer layout: every key that does this turn
    const codes = Object.keys(CSTIMER).filter(c => CSTIMER[c] === turn).map(KEY_LABEL);
    return codes.join(' or ');
  }
  // Shows the keyboard help for the chosen layout.
  function renderKeys() {
    // mark the chosen layout button
    [...$('keys').querySelectorAll('[data-layout]')].forEach(b => b.setAttribute('aria-checked', String(b.dataset.layout === keyLayout)));
    // the help sentence for this layout
    $('keysText').innerHTML = keyLayout === 'letters'
      ? 'Press <kbd>U</kbd> <kbd>R</kbd> <kbd>F</kbd> <kbd>D</kbd> <kbd>L</kbd> <kbd>B</kbd> to turn a side clockwise. Hold <kbd>Shift</kbd> for the other way. Press <kbd>2</kbd> to make your last turn a half turn. <kbd>M</kbd> <kbd>E</kbd> <kbd>S</kbd> turn the middle slices and <kbd>X</kbd> <kbd>Y</kbd> <kbd>Z</kbd> the whole cube. <kbd>Backspace</kbd> undoes.'
      : 'Keys sit where your fingers would turn a real cube, like the virtual cube in csTimer. <kbd>2</kbd> doubles your last turn, <kbd>Backspace</kbd> undoes.';
    // group the csTimer keys by the turn they do
    const groups = {};
    Object.entries(CSTIMER).forEach(([code, t]) => { (groups[t] = groups[t] || []).push(KEY_LABEL(code)); });
    // the csTimer key map (only shown for that layout)
    $('keymap').innerHTML = Object.entries(groups).map(([t, keys]) => `<span>${keys.map(k => `<kbd>${esc(k)}</kbd>`).join('')}<b class="mono">${esc(t)}</b></span>`).join('');
    $('keymap').hidden = keyLayout !== 'cstimer';
    // add the key to each turn button's tooltip
    document.querySelectorAll('[data-turn]').forEach(b => {
      // the keys for this button
      const k = keysFor(b.dataset.turn);
      // e.g. "R' (Right ↺) · key: Shift+R"
      b.title = `${turnWords(Cube.parseMove(b.dataset.turn))}${k ? ` · key: ${k}` : ''}`;
    });
  }
  // Briefly lights up the button for a turn, so key presses can be seen.
  function pressFlash(turn) {
    document.querySelectorAll(`[data-turn="${CSS.escape(turn)}"]`).forEach(b => { b.classList.add('pressed'); setTimeout(() => b.classList.remove('pressed'), 180); });
  }
  // "2" turns the last quarter turn into a half turn (R becomes R2).
  // The "2" key: changes the last turn into a half turn (R becomes R2).
  function doubleLast() {
    // the program lines (without blank lines at the end)
    const lines = trimmedLines();
    // the last line
    const i = lines.length - 1;
    // its text
    const line = i >= 0 ? lines[i].trim() : '';
    // the last line must be an apply line with no comment
    if (!/^apply\b/.test(line) || line.includes('//')) { toast('Turn a side first, then press 2 to make it a half turn.', true); return; }
    // the turns on that line, and the last one
    const parts = line.split(/\s+/), last = parts[parts.length - 1];
    // only a quarter turn can be doubled (not R2 or a name)
    if (!/^([URFDLBMESxyz]|[udlrfb])'?$/.test(last)) { toast('Press 2 straight after a quarter turn to make it a half turn.', true); return; }
    // remember the cube before the change, so we can animate the extra quarter turn
    const prev = result.finalState, base = last.replace("'", '');
    // R or R' becomes R2
    parts[parts.length - 1] = base + '2';
    lines[i] = parts.join(' ');
    // put the changed program in the editor (this compiles it)
    setSource(lines.join('\n') + '\n');
    // show the cube from before...
    view.setState(prev);
    // ...and animate one more quarter turn to reach the half turn
    view.enqueue([{ type: 'move', move: Cube.parseMove(last), done: updateBadge }]);
    // light up the R2 button
    pressFlash(base + '2');
  }
  // Keyboard turns in the simple view.
  function onKey(e) {
    // only in the simple view; ignore Ctrl/Cmd/Alt shortcuts and keys held down
    if (mode !== 'simple' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    // the user is typing in a box: leave the key alone
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    // the tour or the shortcuts list is open
    if (!$('tour').hidden || $('keysDialog').open || $('glossDialog').open) return;
    // Backspace: undo
    if (e.key === 'Backspace') { e.preventDefault(); undoLast(); return; }
    // 2: make the last turn a half turn
    if (e.code === 'Digit2' && !e.shiftKey) { e.preventDefault(); doubleLast(); return; }
    // the turn this key does, if any
    let turn = null;
    // letters layout
    if (keyLayout === 'letters') {
      // which letter key was pressed
      const letter = /^Key([A-Z])$/.exec(e.code);
      // a face or a slice
      if (letter && 'URFDLBMES'.includes(letter[1])) turn = letter[1];
      // X, Y, Z are rotations, written in lowercase in Kubus
      else if (letter && 'XYZ'.includes(letter[1])) turn = letter[1].toLowerCase();
      // Shift turns the other way
      if (turn && e.shiftKey) turn += "'";
    // csTimer layout (Shift is not used there)
    } else if (!e.shiftKey) turn = CSTIMER[e.code] || null;
    // not a turn key
    if (!turn) return;
    // stop the browser using the key (for example scrolling)
    e.preventDefault();
    // do the turn
    appendMove(turn);
    pressFlash(turn);
  }
  // listen for keys on the whole page
  document.addEventListener('keydown', onKey);
  // the Letters / csTimer style buttons
  $('keys').addEventListener('click', e => {
    const b = e.target.closest('[data-layout]');
    if (!b) return;
    // switch layout
    keyLayout = b.dataset.layout;
    // remember it for next time
    try { localStorage.setItem('kubus-keys', keyLayout); } catch (err) { /* ignore */ }
    // update the help text and tooltips
    renderKeys();
  });

  // The ready-made programs in "Try something". source is a function so "Mix it up" is new every time.
  const RECIPES = [
    { title: 'Mix it up', text: '20 random turns, like a competition scramble.',
      source: () => `// 20 random turns\napply ${K.randomScramble(20, Math.random)}\n` },
    { title: 'Six times round', text: 'The same 4 turns repeated 6 times. The cube ends up solved again.',
      source: () => `// The same four turns, six times\nlet sexy = [R, U]\napply (sexy)6\nexpect solved\n` },
    { title: 'Do it, then undo it', text: '7 turns, then the same turns backwards. The compiler sees they cancel.',
      source: () => `// A famous 7-turn recipe, then the same thing backwards\nlet sune = R U R' U R U2 R'\napply sune sune'\nexpect solved\n` },
    { title: 'Swap two corners', text: 'A 14-turn recipe speedcubers use. Only the top layer changes.',
      source: () => `// The T-perm: swaps two corners and two edges on top\napply R U R' U' R' F R2 U' R' U' R U R' F'\nexpect oll\n` },
    { title: 'Flip every edge', text: 'The "superflip": 20 turns that flip all 12 edge pieces.',
      source: () => `// The superflip\napply U R2 F B R B2 R U2 L B2 R U' D' R2 F R' L B2 U2 F2\n` },
    { title: 'Wasteful turns', text: '9 turns with lots of waste. Press Tidy up afterwards.',
      source: () => `// Lots of wasted turns\napply R R R U U' F F2 L L'\n` }
  ];
  // ------------------------------------------------------------ Learn to solve
  // The beginner (layer-by-layer) method, shown on ONE mixed-up cube that is solved a step at a time.
  // On this cube white is on top and yellow on the bottom, so the guide starts with yellow on the bottom.
  // The mixed-up cube is made by undoing all seven recipes from a solved cube, so doing the recipes in
  // order solves it. Checked on the cube model: every recipe keeps everything the earlier steps solved
  // (the cross stays after step 2, the bottom layer after step 3, and so on), the corner recipe in
  // step 6 keeps the front-left corner where it is and does not twist corners, and the edge recipe
  // in step 7 keeps the back edge where it is.
  const GUIDE = [
    { title: 'A yellow cross on the bottom', check: 'cross',
      goal: 'Make a plus sign of yellow on the bottom, with each arm matching the centre colour of its side.',
      how: 'There is no recipe to learn here. Find a yellow edge piece in the top layer. Turn the top (U) until its other colour sits above the centre of the same colour, then turn that side twice (like F2) to bring it down. Do this for all four yellow edges.',
      recipe: 'U R2 U F2 U L2 U B2', note: 'Four times: turn the top, then bring an edge down.' },
    { title: 'The bottom corners', check: '',
      goal: 'Finish the whole yellow side, with the corners matching the sides too.',
      how: 'Find a corner with yellow on it in the top layer. Turn the top until the corner is right above the place it belongs, and hold the cube so that place is at the front-right-bottom. Then repeat the recipe until the corner drops in with yellow facing down. It can take up to 6 times.',
      recipe: "(R U R' U')3", note: 'On this cube it takes 3 times.' },
    { title: 'The middle layer', check: 'f2l',
      goal: 'Put the four edge pieces of the middle layer in place. Now the bottom two layers are done.',
      how: 'Find an edge in the top layer with no white on it. Turn the top until its front colour matches the front centre. If its top colour matches the right centre, use the recipe below. If it matches the left centre, use the mirror recipe: U\' L\' U L U F U\' F\'. If an edge is stuck in the wrong middle place, do the recipe once to pop it out to the top.',
      recipe: "U R U' R' U' F' U F", note: 'Puts the edge into the front-right place.' },
    { title: 'A white cross on top', check: '',
      goal: 'Make a white plus sign on the top face. The sides of the top layer do not matter yet.',
      how: 'Look at the top. You will see a white dot, an L shape, a line, or the cross already. Hold an L at the back-left, or a line from left to right, and do the recipe. Repeat until you have the cross (a dot needs it three times).',
      recipe: "F R U R' U' F'", note: 'Only the top layer changes.' },
    { title: 'The whole top white', check: 'oll',
      goal: 'Make the entire top face white.',
      how: 'Hold the cube so a corner without white on top is at the front-right-top. Do the recipe. If the top is not all white yet, turn the top (U) to bring another such corner to the front-right and do it again.',
      recipe: "R U R' U R U2 R'", note: 'Speedcubers call this recipe the "Sune".' },
    { title: 'Top corners in their places', check: '',
      goal: 'Move each top corner to the place between its three matching centres, so all its colours match.',
      how: 'Find a corner that is already between its three matching centres, and hold it at the front-left-top. Do the recipe, which moves the other three corners around and keeps the top white. Repeat until all four are in place. If none is in place, do it once from anywhere first.',
      recipe: "R' F R' B2 R F' R' B2 R2", note: 'The front-left corner stays where it is.' },
    { title: 'Top edges: done!', check: 'solved',
      goal: 'Move the last edges to their places. The cube is solved.',
      how: 'Find a side whose top edge is already right, and hold that side at the back. Do the recipe, which moves the other three edges around. If it is not solved yet, do it once more. If no edge is right, do it once from anywhere first.',
      recipe: "R U' R U R U R U' R' U' R2", note: 'The back edge stays where it is.' }
  ];
  // Cubing words and what they mean (shown in the glossary and when hovering a dotted word).
  const GLOSSARY = {
    'Recipe': 'A fixed list of turns that does one job. Cubers call it an algorithm.',
    'Centre': 'The middle piece of each side. It never moves, so it tells you the colour that side will be.',
    'Edge': 'A piece with two colours, between two centres. There are 12.',
    'Corner': 'A piece with three colours. There are 8.',
    'Scramble': 'Random turns that mix up the cube.',
    'Cross': 'A plus sign on one side: the centre and its four edges, each matching its side.',
    'F2L': 'First two layers: the bottom and middle layers solved.',
    'OLL': 'Orient the last layer: make the top face one colour, without caring where the pieces are.',
    'OCLL': 'OLL when the top edges are already flipped right, so only the top corners need twisting.',
    'PLL': 'Permute the last layer: move the top pieces to their places. The last step.',
    'CMLL': 'In Roux: solve the four top corners, ignoring the middle slice.',
    'EOLine': 'In ZZ: flip every edge the right way and put the front and back bottom edges in place.',
    'Oriented': 'An edge facing the right way. A flipped edge has its colours the wrong way round.',
    'Block': 'A solid chunk of solved pieces, named by its size in pieces, like 2\u00d72\u00d72.',
    'CFOP': 'The most popular speed method: Cross, F2L, OLL, PLL. Named after its four steps.',
    'Roux': 'A speed method built from two side blocks, using lots of middle-slice turns.',
    'ZZ': 'A speed method that flips every edge first, so the rest needs no front or back turns.',
    'Petrus': 'A speed method that grows one block step by step.',
    'HTM / QTM / STM': 'Ways to count turns: half turn, quarter turn and slice turn metric (see the Moves tab).'
  };
  // the words that get a dotted underline when they appear in method and step text
  const TERMS = ['F2L', 'OCLL', 'OLL', 'PLL', 'CMLL', 'EOLine', 'CFOP', 'Roux', 'ZZ', 'Petrus'];
  const TERM_RE = new RegExp(`(^|[^A-Za-z0-9])(${TERMS.join('|')})(?=$|[^A-Za-z0-9])`, 'g');
  // Takes text that is already escaped and puts an explanation on every cubing word in it.
  const terms = html => html.replace(TERM_RE, (m, before, word) => `${before}<abbr class="term" tabindex="0" title="${esc(GLOSSARY[word])}">${word}</abbr>`);
  // the recipe's moves (as written) for a guide step
  const guideMoves = step => K.compile(`apply ${step.recipe}`).applies[0].raw;
  // The whole walkthrough as one program: the mix-up, then each step's recipe (and a check where
  // Kubus has one). The mix-up is all seven recipes undone, tidied up by the optimizer.
  const guideProgram = (() => {
    const all = GUIDE.map(g => g.recipe).join(' ');
    const mixUp = K.toText(K.compile(`apply (${all})'`).applies[0].opt);
    return '// Learn to solve: one mixed-up cube, solved step by step with the beginner method\n' +
      `// The mix-up (it is the seven recipes below, undone):\napply ${mixUp}\n` +
      GUIDE.map((g, i) => `// Step ${i + 1}: ${g.title}\napply ${g.recipe}\n${g.check ? `expect ${g.check}\n` : ''}`).join('');
  })();
  // how many turns the mix-up has (shown in step 0)
  const GUIDE_MIX_TURNS = K.compile(guideProgram).applies[0].opt.length;
  // Loads the walkthrough (unless it is already loaded) and shows the cube just before step i (0 = the mix-up).
  function guideAt(i) {
    if (src.value !== guideProgram) setSource(guideProgram);
    view.stop();
    playing = false;
    view.setState(stateBeforeApply(i + 1));
    updateBadge();
    updateButtons();
  }
  // Opens step i in the list (and closes the others), so the reader sees the step being played.
  function openStep(i) {
    $('guide').querySelectorAll('details[data-step]').forEach(d => { d.open = parseInt(d.dataset.step, 10) === i; });
  }
  // Draws the guide: how to read moves, the 7 steps, then the glossary.
  function renderGuide() {
    const steps = GUIDE.map((g, i) => `<details data-step="${i}">
        <summary><span class="g-num">${i + 1}</span>${esc(g.title)}</summary>
        <div class="g-body">
          <p class="g-goal"><strong>Goal:</strong> ${esc(g.goal)}</p>
          <p>${esc(g.how)}</p>
          <span class="g-label">Recipe</span>
          <div class="g-recipe">${guideMoves(g).map(fchip).join('')}</div>
          <div class="g-actions"><button type="button" class="btn primary" data-guide="${i}">Show me step ${i + 1}</button><small>${esc(g.note)}</small></div>
        </div>
      </details>`).join('');
    $('guide').innerHTML =
      `<p class="guide-read"><strong>How to read a recipe.</strong> Each letter is a side: <b>U</b> top, <b>D</b> bottom, <b>F</b> front, <b>B</b> back, <b>L</b> left, <b>R</b> right. A letter alone turns that side clockwise, as if you were looking straight at it. <b>'</b> turns it the other way, and <b>2</b> turns it twice. Keep the cube in the same position while you do a recipe. Hover over a move to see it in words.</p>
      <p class="guide-intro s-sub">Most guides start with white. On this cube white is on top, so we start with yellow on the bottom; the steps are the same for any colour.</p>
      <details data-step="-1" open>
        <summary><span class="g-num">0</span>Mix it up</summary>
        <div class="g-body">
          <p class="g-goal"><strong>Goal:</strong> Start from a mixed-up cube.</p>
          <p>With a real cube, first mix it up: do 20 or more random turns of any sides. Here, press the button to watch this cube get mixed up. Then do steps 1 to 7 in order. Each step only solves its own part, so the cube is solved only at the end of step 7.</p>
          <div class="g-actions"><button type="button" class="btn primary" id="guideStart">Mix it up</button><small>${GUIDE_MIX_TURNS} random-looking turns. Press Skip to the end to go faster.</small></div>
        </div>
      </details>
      ${steps}
      <p class="kd-note">New words? Open the <strong>Rubik's glossary</strong> at the top of the page.</p>`;
  }
  renderGuide();
  // ------------------------------------------------------------ Rubik's glossary
  // The header's "Rubik's glossary" button opens a dialog with every word in GLOSSARY.
  $('glossDialogBody').innerHTML = Object.entries(GLOSSARY).map(([w, d]) => `<dt>${esc(w)}</dt><dd>${esc(d)}</dd>`).join('');
  const openGlossary = () => { const d = $('glossDialog'); if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); $('glossDialogClose').focus(); };
  const closeGlossary = () => { const d = $('glossDialog'); if (typeof d.close === 'function') d.close(); else d.removeAttribute('open'); };
  $('btnGlossary').addEventListener('click', openGlossary);
  $('glossDialogClose').addEventListener('click', closeGlossary);
  // a click on the dark area around it closes it
  $('glossDialog').addEventListener('click', e => { if (e.target === $('glossDialog')) closeGlossary(); });
  // "Show me step N": plays only step N's recipe, starting from the cube the steps before it left.
  $('guide').addEventListener('click', e => {
    // Step 0: load the walkthrough and play the mix-up from a solved cube
    if (e.target.closest('#guideStart')) {
      if (src.value !== guideProgram) setSource(guideProgram);
      const mix = result.applies[0];
      playMoves(Cube.solved(), mix.opt, 'Step 0: Mix it up', mix.line, () => {
        toast('The cube is mixed up. Step 1 is open: press Show me when you are ready.');
        openStep(0);
      }, 'Mix-up turn');
      toast('Mixing up the cube.');
      return;
    }
    const b = e.target.closest('[data-guide]');
    if (!b) return;
    const i = parseInt(b.dataset.guide, 10), g = GUIDE[i];
    guideAt(i);
    // apply line 0 is the mix-up, so step i is apply line i + 1
    const ap = result.applies[i + 1];
    playMoves(stateBeforeApply(i + 1), ap.raw, `Step ${i + 1}: ${g.title}`, ap.line, () => {
      // finished: say so and open the next step, ready for its Show me
      if (i + 1 < GUIDE.length) { toast(`Step ${i + 1} done. Step ${i + 2} is open: press Show me when you are ready.`); openStep(i + 1); }
      else toast('Solved! That is the whole beginner method.');
    }, 'Recipe turn');
    toast(`Step ${i + 1}: ${g.title}.`);
  });
  // the welcome card's button: jump to the guide and open step 1
  $('sLearnJump').addEventListener('click', () => {
    $('sLearnCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    // nothing plays yet: the reader starts with step 0, "Mix it up"
    openStep(-1);
  });

  // one button per recipe
  $('recipes').innerHTML = RECIPES.map((r, i) => `<button type="button" class="recipe" data-recipe="${i}"><strong>${esc(r.title)}</strong><span>${esc(r.text)}</span></button>`).join('');

  // the timer that clears the message
  let toastTimer = null;
  // Shows a short message under "Your turns" for 6 seconds. warn = show it in yellow.
  function toast(msg, warn) {
    // the message line
    const el = $('sToast');
    el.textContent = msg;
    // yellow for warnings
    el.classList.toggle('warn', !!warn);
    // cancel the old timer
    clearTimeout(toastTimer);
    // clear the message after 6 seconds
    if (msg) toastTimer = setTimeout(() => { el.textContent = ''; }, 6000);
  }

  // Counts the structures in the program (repeats, inverses, names, commutators) for the simple view.
  function countStructure() {
    // the counters
    const c = { repeats: 0, backwards: 0, names: new Set(), shortcuts: 0 };
    // walk the whole tree
    (function walk(n) {
      if (!n) return;
      if (n.type === 'Repeat') c.repeats++;
      if (n.type === 'Inverse') c.backwards++;
      if (n.type === 'Ref') c.names.add(n.name);
      if (n.type === 'Comm' || n.type === 'Conj') c.shortcuts++;
      // look inside sequences...
      (n.items || []).forEach(walk);
      // ...and inside every other kind of node
      ['body', 'a', 'b', 'alg'].forEach(k => n[k] && walk(n[k]));
    // start from every statement
    })({ items: result.ast.stmts });
    return c;
  }

  // Updates the simple view: the list of turns and the "What the compiler did" card.
  function renderSimple() {
    // the program changed since the last solve: hide the solve result and comparison
    if (!lastSolve || src.value !== lastSolve.text) { $('sResultCard').hidden = true; $('compare').hidden = true; }
    // every turn as written (before the optimizer)
    const moves = result.applies.flatMap(a => a.raw);
    // the turn counter
    $('sCount').textContent = moves.length;
    // a chip for each turn (at most 120), or a hint if there are none
    $('sMoves').innerHTML = moves.length
      ? moves.slice(0, 120).map(fchip).join('') + (moves.length > 120 ? `<span class="fchip">+${moves.length - 120} more</span>` : '')
      : '<span class="none">No turns yet. Tap a button above to turn a side, or try something below.</span>';

    // c = the counts, d = every message
    const c = result.counts, d = result.diagnostics;
    // the first error of a stage
    const first = stage => d.find(x => x.stage === stage && x.severity === 'error');
    // the four steps: [class, title, stage name, text]
    const items = [];
    // nothing typed yet
    if (!result.tokens.length) {
      items.push(['', 'Read', 'lexer', 'Nothing to read yet.']);
      items.push(['', 'Understand', 'parser', 'Waiting for your first turn.']);
      items.push(['', 'Check', 'checker', 'Nothing to check yet.']);
      items.push(['', 'Tidy up', 'optimizer', 'Nothing to tidy yet.']);
    // there is a program
    } else {
      // step 1: the lexer
      const lx = first('lexer');
      items.push(lx ? ['bad', 'Read', 'lexer', `Found something it doesn't recognise. ${lx.message}`]
        : ['ok', 'Read', 'lexer', `Split the program into ${plural(result.tokens.length, 'word')}: one for each turn, plus a few instructions.`]);
      // step 2: the parser
      const px = first('parser');
      // a parser error
      if (px) items.push(['bad', 'Understand', 'parser', `Couldn't make sense of part of it. ${px.message}`]);
      // no error: describe what it found
      else {
        // count the structures
        const s = countStructure(), parts = [];
        if (s.repeats) parts.push(plural(s.repeats, 'repeat'));
        if (s.backwards) parts.push(`${s.backwards} "do it backwards"`);
        if (s.names.size) parts.push(plural(s.names.size, 'named recipe'));
        if (s.shortcuts) parts.push(plural(s.shortcuts, 'shortcut'));
        // "a, b and c"
        const listed = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
        // or just a plain list of turns
        items.push(['ok', 'Understand', 'parser', parts.length ? `Found ${listed}, and worked out what each one means.` : 'A plain list of turns, done in order.']);
      }
      // step 3: the checker
      const cx = first('checker');
      // warnings
      const tips = d.filter(x => x.severity === 'warning');
      // expect checks that passed
      const passes = d.filter(x => x.severity === 'pass').length;
      // a sentence about the passed checks
      const passText = passes ? ` It also checked the cube ${passes === 1 ? 'once' : passes + ' times'}, and every check passed.` : '';
      // an error
      if (cx) items.push(['bad', 'Check', 'checker', cx.message]);
      // only warnings
      else if (tips.length) {
        // are they about turns that could be combined?
        const combine = tips.filter(t => /can be written|cancel out/.test(t.message)).length;
        items.push(['tip', 'Check', 'checker', (combine ? `No mistakes, but some turns in a row could be combined into one. Tidy up will do it.` : `No mistakes, but it found ${plural(tips.length, 'thing')} worth a look.`) + passText]);
      // nothing wrong
      } else items.push(['ok', 'Check', 'checker', 'No mistakes found.' + passText]);
      // step 4: the optimizer
      const saved = c.rawMoves - c.optMoves;
      items.push(saved > 0
        ? ['ok', 'Tidy up', 'optimizer', `Removed ${plural(saved, 'wasted turn')}, like a turn followed by its opposite. The cube only does ${plural(c.optMoves, 'turn')} instead of ${c.rawMoves}.`]
        : ['ok', 'Tidy up', 'optimizer', c.rawMoves ? 'Nothing wasted: every turn is needed.' : 'No turns to tidy.']);
    }
    // show the four steps
    $('sSteps').innerHTML = items.map(([cls, title, tech, text], i) =>
      `<li class="${cls}"><span class="n">${i + 1}</span><div><strong>${title}<small>${tech}</small></strong><span>${esc(text)}</span></div></li>`).join('');
  }

  // Replaces the whole program and compiles it. Used by every button that changes the program.
  function setSource(text) {
    // the new program
    src.value = text;
    // follow the cursor again
    pinnedTrace = 0;
    // the program is now the user's own, not an example
    $('example').value = 'mine';
    // compile and update the page
    compileNow();
  }
  // the program's lines, without blank lines at the end
  const trimmedLines = () => { const t = src.value.replace(/\s+$/, ''); return t ? t.split('\n') : []; };

  // Adds one turn to the program (a face button or a key in the simple view).
  function appendMove(name) {
    // the cube before the turn, so we can animate just this one turn
    const prev = result.finalState;
    // the program's lines
    const lines = trimmedLines();
    // the last line
    const last = lines.length ? lines[lines.length - 1].trim() : '';
    // if the last line is an apply line, add the turn to it...
    if (/^apply\b/.test(last) && !last.includes('//')) lines[lines.length - 1] = lines[lines.length - 1].replace(/\s+$/, '') + ' ' + name;
    // ...otherwise start a new apply line
    else lines.push('apply ' + name);
    // put it in the editor (this compiles it)
    setSource(lines.join('\n') + '\n');
    // clear any old message
    toast('');
    // show the cube from before...
    view.setState(prev);
    // ...and animate the new turn
    view.enqueue([{ type: 'move', move: Cube.parseMove(name), done: updateBadge }]);
  }

  // Removes the last turn (or the last line) from the program.
  function undoLast() {
    // the cube before, and the program lines
    const prev = result.finalState, lines = trimmedLines();
    // the last line
    let i = lines.length - 1;
    // skip blank lines and comments
    while (i >= 0 && (!lines[i].trim() || lines[i].trim().startsWith('//'))) i--;
    // nothing left
    if (i < 0) { toast('Nothing to undo.', true); return; }
    // its text
    const line = lines[i].trim();
    // the turn that was removed (if any), so we can animate undoing it
    let undone = null;
    // an apply line
    if (/^apply\b/.test(line) && !line.includes('//')) {
      // its words
      const parts = line.split(/\s+/);
      // the last word as a move (null if it is a name)
      const mv = parts.length > 1 ? Cube.parseMove(parts[parts.length - 1]) : null;
      // more than one turn on the line: remove just the last one
      if (mv && parts.length > 2) { parts.pop(); lines[i] = parts.join(' '); undone = mv; }
      // only one turn: remove the whole line
      else { lines.splice(i, 1); undone = mv; }
    // any other line: remove it
    } else lines.splice(i, 1);
    // put the changed program in the editor
    setSource(lines.length ? lines.join('\n') + '\n' : '');
    // a real turn was removed
    if (undone && undone.q) {
      // show the cube from before...
      view.setState(prev);
      // ...and animate the opposite turn
      view.enqueue([{ type: 'move', move: Cube.invert(undone), done: updateBadge }]);
      // say what was undone
      toast(`Undid ${turnWords(undone)}.`);
    // a whole line was removed
    } else toast('Removed the last step.');
  }

  // "Tidy up": replaces the program with the optimizer's output (names and repeats written out).
  function tidy() {
    // moves before and after the optimizer
    const before = result.counts.rawMoves, after = result.counts.optMoves;
    // nothing to tidy
    if (!before) { toast('Nothing to tidy yet.', true); return; }
    // the program has an error
    if (result.counts.errors) { toast('Fix the problem shown in "What the compiler did" first.', true); return; }
    // nothing would change
    if (before === after && !result.lets.size) { toast('Nothing to tidy: every turn is needed.'); return; }
    // the new program lines
    const out = [];
    // rebuild the program from the timeline
    for (const ev of result.timeline) {
      // apply lines get the optimized moves
      if (ev.type === 'apply' && ev.opt.length) out.push('apply ' + K.toText(ev.opt));
      else if (ev.type === 'reset') out.push('reset');
      else if (ev.type === 'expect') out.push('expect ' + ev.state);
    }
    // put it in the editor
    setSource(out.length ? out.join('\n') + '\n' : '');
    // say what happened
    toast(before === after ? 'Tidied: every turn is now listed one by one.' : `Tidied: removed ${plural(before - after, 'wasted turn')} (${before} → ${after}). The cube looks exactly the same.`);
  }

  // "Solve by rewinding": plays every turn backwards, which brings the cube back to solved.
  function rewind() {
    // the program has an error
    if (result.counts.errors) { toast('Fix the problem shown in "What the compiler did" first.', true); return; }
    // already solved
    if (Cube.CHECKS.solved.test(result.finalState) === 0) { toast('The cube is already solved.'); return; }
    // all moves since the last reset
    let seg = [];
    // collect them
    for (const ev of result.timeline) { if (ev.type === 'reset') seg = []; else if (ev.type === 'apply') seg = seg.concat(ev.opt); }
    // reverse the order and undo each move
    const back = seg.slice().reverse().map(Cube.invert);
    toast(`Playing ${plural(back.length, 'turn')} backwards...`);
    // play them, then clear the program
    playMoves(result.finalState, back, 'Solving by rewinding', 0, () => { setSource(''); toast(`Solved by playing ${plural(back.length, 'turn')} backwards.`); }, 'Rewinding: turn');
  }

  // ------------------------------------------------------------ solving methods
  // Every method solves the same cube; the chosen one is played and written
  // into the program as named steps, each followed by an expect check.
  // the solvers (methods.js)
  const Methods = window.Methods;
  const TPS = 6;   // turns per second of a fast cuber, for the time estimate
  // the method chosen now
  let method = 'cfop';
  // use the method picked on an earlier visit, if it is a real one
  try { const m = localStorage.getItem('kubus-method'); if (Methods.INFO[m]) method = m; } catch (err) { /* ignore */ }
  // counts turns the usual way (every face or slice turn counts 1)
  const stm = moves => Methods.count(moves).stm;

  // Draws the method buttons and the description of the chosen method.
  function renderMethodPick() {
    // one button per method
    $('methodPick').innerHTML = Methods.ORDER.map(m => `<button type="button" role="radio" data-method="${m}" aria-checked="${m === method}" title="${esc(GLOSSARY[Methods.INFO[m].name] || '')}">${Methods.INFO[m].name}</button>`).join('');
    // the chosen method's info
    const info = Methods.INFO[method];
    // its short description and who it is named after
    $('methodAbout').innerHTML = `${terms(esc(info.short))} <span class="by">Named after ${esc(info.by)}.</span>`;
    // the Solve button text
    $('sSolve').textContent = `Solve with ${info.name}`;
  }

  // Splits a solve into the parts that are played one by one. only = just one stage (for Replay).
  function methodParts(m, sol, only) {
    // info about the method, and the list of parts
    const info = Methods.INFO[m], parts = [];
    // for each stage
    sol.stages.forEach((st, i) => {
      // only one stage wanted, and this is not it
      if (only && st.key !== only) return;
      // the stage's info and label
      const si = info.stages[i], label = `Step ${i + 1} of ${sol.stages.length}, ${si.name}`;
      // the stage has parts (CFOP F2L: 4 pairs): one part each
      if (st.parts && st.parts.length) {
        st.parts.forEach(p => parts.push({ stage: st.key, moves: p.moves, label: `${label}, ${p.label}`, done: `${si.name}: ${p.label} in its slot (${p.note})` }));
      // otherwise the whole stage is one part (if it has moves)
      } else if (st.moves.length) parts.push({ stage: st.key, moves: st.moves, label, done: `${si.name} done` });
    });
    return parts;
  }

  // Writes a solve as a Kubus program: a let for each stage, then apply + expect for each stage.
  // The expect lines let the compiler prove that each stage really worked.
  function programFor(m, sol, base) {
    // the method's info
    const info = Methods.INFO[m];
    // names already used in the user's program
    const taken = new Set(K.compile(base.join('\n') + '\n').lets.keys());
    // picks a free name: left_block, then left_block_2, and so on
    const name = stem => { let n = stem, k = 2; while (taken.has(n)) n = `${stem}_${k++}`; taken.add(n); return n; };
    // the let lines start with a comment that names the method
    const lets = ['', `// Solved with ${info.name}: ${info.stages.map(st => st.name).join(', ')}`], applies = [];
    // for each stage
    sol.stages.forEach((st, i) => {
      // its info
      const si = info.stages[i];
      // stages with parts get one let per part
      if (st.parts && st.parts.length) {
        const names = st.parts.map((p, j) => { const n = name(`${si.let}_${j + 1}`); lets.push(`let ${n} = ${K.toText(p.moves)}   // ${p.note}`); return n; });
        applies.push(`apply ${names.join(' ')}`);
      // otherwise one let for the stage
      } else if (st.moves.length) { const n = name(si.let); lets.push(`let ${n} = ${K.toText(st.moves)}`); applies.push(`apply ${n}`); }
      // check the stage with its expect state
      applies.push(`expect ${si.check}`);
    });
    // all the lets first, then the applies and expects
    return lets.concat(applies);
  }

  // Highlights the stage that is playing in the result card.
  function highlightStage(stage) {
    [...$('resultSteps').children].forEach(li => li.classList.toggle('active', li.dataset.stage === stage));
  }

  // Plays a solve stage by stage, with a short pause and a message after each stage.
  function playStages(from, parts, title, onDone) {
    // stop anything that is playing
    view.stop();
    playing = true;
    cursor = steps.length;
    updateButtons();
    // start from the given cube
    view.setState(from);
    // the jobs for the cube view
    const jobs = [];
    // for each part
    parts.forEach(p => {
      // a job for each move, with status text
      p.moves.forEach((m, i) => jobs.push({ type: 'move', move: m,
        before: () => { highlightStage(p.stage); setStatus(`${title}: ${p.label}`, `move ${i + 1} of ${p.moves.length}<b>${esc(Cube.moveName(m))}</b>`, '', `${p.label}: turn ${i + 1} of ${p.moves.length}, ${turnWords(m)}`); },
        done: updateBadge }));
      // pause after the part and say it is done
      jobs.push({ type: 'wait', ms: 700, before: () => setStatus(p.done, '', 'pass', p.done) });
    });
    // at the end: say the cube is solved
    jobs.push({ type: 'wait', ms: 0, done: () => { playing = false; updateButtons(); highlightStage(null); setStatus(`Solved with ${title}`, '', 'pass', `Solved with ${title}`); if (onDone) onDone(); } });
    // start
    view.enqueue(jobs);
  }

  // Fills the "How ... solved it" card: one row per stage, with its turns and its expect check.
  function renderResult(m, sol) {
    // the method's info
    const info = Methods.INFO[m];
    // title and short description
    $('resultTitle').textContent = `How ${info.name} solved it`;
    $('resultSub').innerHTML = terms(esc(info.short));
    // one row per stage
    $('resultSteps').innerHTML = sol.stages.map((st, i) => {
      // the stage's info and its number of turns
      const si = info.stages[i], n = stm(st.moves);
      // for CFOP F2L, show each pair's turns too
      const count = st.parts && st.parts.length
        ? `${plural(n, 'turn')}: ${st.parts.map(p => stm(p.moves)).join(' + ')}`
        : n ? plural(n, 'turn') : 'already done';
      // the row, with a Replay button if the stage has moves
      return `<li data-stage="${st.key}"><span class="n">${i + 1}</span><div><strong>${terms(esc(si.name))}</strong><span>${terms(esc(si.plain))}</span><em>${count} · checked with <code>expect ${si.check}</code></em></div>
        ${st.moves.length ? `<button type="button" class="link-btn" data-replay="${st.key}">Replay</button>` : '<span></span>'}</li>`;
    }).join('');
    // the total at the bottom
    $('resultFoot').textContent = `${plural(sol.stm, 'turn')} in total. The solution was added to your program as named steps, each followed by a check that the compiler verified.`;
    // show the card
    $('sResultCard').hidden = false;
  }

  // Fills the comparison of all four methods: a bar for each, shortest first.
  function renderCompare(cmp, current) {
    // the methods that worked, fewest turns first
    const ok = cmp.results.filter(r => r.ok).sort((a, b) => a.stm - b.stm || a.htm - b.htm);
    // none worked: hide it
    if (!ok.length) { $('compare').hidden = true; return; }
    // the longest (for bar widths), the shortest and the longest method
    const max = Math.max(...ok.map(r => r.stm)), best = ok[0], worst = ok[ok.length - 1];
    // the title names the winner
    $('compareTitle').textContent = `Shortest for this cube: ${Methods.INFO[best.method].name}, ${best.stm} turns`;
    // one row per method
    $('compareList').innerHTML = ok.map(r => {
      // its info
      const info = Methods.INFO[r.method];
      // name, badges, bar, turns, time estimate and a Watch/Replay button
      return `<li class="${r.method === current ? 'current' : ''}${r.method === best.method ? ' best' : ''}">
        <div class="c-name"><strong>${terms(esc(info.name))}</strong>${r.method === best.method ? '<span class="badge">Fewest turns</span>' : ''}${r.method === current ? '<span class="badge plain">Playing</span>' : ''}</div>
        <div class="c-bar" aria-hidden="true"><i style="width:${(100 * r.stm / max).toFixed(1)}%"></i></div>
        <div class="c-num"><b>${r.stm}</b> turns<small>about ${(r.stm / TPS).toFixed(1)} s</small></div>
        <button type="button" class="link-btn" data-play-method="${r.method}">${r.method === current ? 'Replay' : 'Watch'}</button></li>`;
    }).join('');
    // how long all four solvers took
    const total = cmp.results.reduce((n, r) => n + (r.ms || 0), 0);
    // methods whose count would change if slice turns counted as two
    const slices = ok.filter(r => r.htm !== r.stm).map(r => `${Methods.INFO[r.method].name} would be ${r.htm}`);
    // the difference between the best and worst
    const gap = worst.stm - best.stm;
    // the sentence under the list
    $('compareFoot').textContent = (gap ? `${Methods.INFO[best.method].name} needs ${gap} fewer ${gap === 1 ? 'turn' : 'turns'} than ${Methods.INFO[worst.method].name} here. ` : 'All four need the same number of turns here. ')
      + `Times assume a fast cuber doing ${TPS} turns a second. A middle-slice turn counts as one turn`
      + (slices.length ? ` (counted as two, ${slices.join(' and ')}).` : '.')
      + ` All four were worked out in ${Math.max(1, Math.round(total))} ms.`;
    // show it
    $('compare').hidden = false;
  }

  // true once the solver tables are built
  let ready = false;
  // Runs fn once the solvers are ready, building their tables first if needed.
  function whenReady(fn) {
    // already ready
    if (ready) { fn(); return; }
    // the first solve takes a moment, so tell the user
    toast('Getting the solvers ready (only the first time)...');
    // wait a moment so the message can show, then build and run
    setTimeout(() => { Methods.warmUp(); ready = true; fn(); }, 40);
  }

  // Solves the current cube with method m, plays it and writes it into the program.
  function solveWith(m) {
    // the program has an error
    if (result.counts.errors) { toast('Fix the problem shown in "What the compiler did" first.', true); return; }
    // remember the choice
    method = m;
    try { localStorage.setItem('kubus-method', m); } catch (err) { /* ignore */ }
    // update the method buttons
    renderMethodPick();
    // start = the cube to solve, base = the program before the solve, cmp = the comparison
    let start, base, cmp = null;
    // the user just solved with another method: reuse the same starting cube and comparison
    if (lastSolve && src.value === lastSolve.text) { start = lastSolve.start; base = lastSolve.base; cmp = lastSolve.compare; }
    // a new solve
    else {
      // nothing to solve
      if (Cube.CHECKS.solved.test(result.finalState) === 0) { toast('The cube is already solved. Mix it up first.'); return; }
      // solve the cube as it is now
      start = result.finalState; base = trimmedLines();
    }
    // the tables may still need building
    whenReady(() => {
      // solve with all four methods (to compare)
      if (!cmp) cmp = Methods.compare(start);
      // the chosen method's result
      const sol = cmp.results.find(r => r.method === m);
      const info = Methods.INFO[m];
      // it failed (very rare)
      if (!sol || !sol.ok) { toast(`Sorry, ${info.name} could not finish this one.`, true); return; }
      // add the solve to the program as named steps
      setSource(base.concat(programFor(m, sol, base)).join('\n') + '\n');
      // remember this solve, so other methods can be compared on the same cube
      lastSolve = { start, base, text: src.value, compare: cmp, method: m };
      // fill in the result and comparison cards
      renderResult(m, sol);
      renderCompare(cmp, m);
      // say what is happening
      toast(`Solving with ${info.name}: ${plural(sol.stm, 'turn')} in ${sol.stages.length} steps.`);
      // play it stage by stage
      playStages(start, methodParts(m, sol), info.name);
    });
  }

  // Replays one stage of the last solve (the Replay button on a stage).
  function replayStage(key) {
    // nothing solved yet
    if (!lastSolve) return;
    // the last solve
    const sol = lastSolve.compare.results.find(r => r.method === lastSolve.method);
    // the cube before the solve
    let s = lastSolve.start;
    // do the earlier stages without animation to get the cube before this stage
    for (const st of sol.stages) { if (st.key === key) break; s = Cube.applyAll(s, st.moves); }
    // play just that stage
    playStages(s, methodParts(lastSolve.method, sol, key), Methods.INFO[lastSolve.method].name);
  }

  // Switches between the simple view and the code view. fromHash = the change came from the URL.
  function setMode(m, fromHash) {
    // remember the view
    mode = m;
    // the body's class hides the parts that belong to the other view (see style.css)
    document.body.classList.toggle('mode-simple', m === 'simple');
    document.body.classList.toggle('mode-code', m === 'code');
    // the button text
    $('btnMode').textContent = m === 'simple' ? 'Show the code' : 'Back to simple view';
    // both views share one canvas: move it into the right place
    const canvas = $('cubeCanvas'), host = m === 'code' ? $('cubePanel') : $('simpleCubeHost');
    host.insertBefore(canvas, host.firstChild);
    // face letters only in the code view
    view.setLabels(m === 'code' ? $('showLabels').checked : false);
    // put the view in the URL (#code or #simple), so a reload keeps it
    if (!fromHash) { try { location.hash = m; } catch (err) { /* ignore */ } }
    // show the final cube
    showFinal();
    syncScroll();
  }

    // ------------------------------------------------------------ copy inverse
  // The inverse of a move list undoes it: the same moves in reverse order, each turned the other way.
  // (R U R' U')' = U R U' R'. Applying a line and then its inverse gives back the cube you started with.
  const inverseOf = moves => moves.slice().reverse().map(Cube.invert);
  // Copies the inverse of one apply line and says so on the button for 2 seconds.
  function copyInverse(btn, ap) {
    const text = K.toText(inverseOf(ap.opt));
    const say = msg => { btn.textContent = msg; setTimeout(() => { btn.textContent = 'Copy inverse'; }, 2000); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => say('Copied'), () => { say('Copy blocked'); prompt('The inverse of this line:', text); });
    // no clipboard (some browsers on file://): show it so it can be copied by hand
    } else prompt('The inverse of this line:', text);
  }

  // ------------------------------------------------------------ save and open
  // Saves the program as a .kubus text file in the Downloads folder.
  function saveProgram() {
    // a Blob is a file made in memory; the link below "downloads" it
    const blob = new Blob([src.value], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'program.kubus';
    a.click();
    // free the memory once the download has started
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  // Opens a .kubus (or .txt) file chosen by the user and loads it as the program.
  function openProgram(file) {
    if (!file) return;
    // programs are small text files; refuse anything big, which is probably the wrong file
    if (file.size > 200000) { alert(`${file.name} is too big to be a Kubus program.`); return; }
    file.text().then(text => setSource(text), () => alert(`Could not read ${file.name}.`));
  }
  $('btnSave').addEventListener('click', saveProgram);
  // the Open button clicks the hidden file picker
  $('btnOpen').addEventListener('click', () => $('openFile').click());
  $('openFile').addEventListener('change', e => { openProgram(e.target.files[0]); e.target.value = ''; });

  // ------------------------------------------------------------ shortcuts list
  // The Shortcuts button opens a list of every keyboard shortcut on the page.
  // It is built each time it opens, so the csTimer keys come from the CSTIMER table
  // and the list always matches what the keys really do.
  // keys: array of key groups, each an array of key names; "+" joins keys pressed together.
  const kbd = keys => keys.map(group => group.map(k => `<kbd>${esc(k)}</kbd>`).join(' + ')).join(' <span>or</span> ');
  const row = (keys, text) => `<div class="kd-row"><div class="kd-keys">${kbd(keys)}</div><div>${text}</div></div>`;
  const section = (title, rows, note) => `<section class="kd-section"><h3>${title}${note ? `<small>${note}</small>` : ''}</h3>${rows.join('')}</section>`;
  function renderShortcuts() {
    // Cmd on a Mac, Ctrl everywhere else
    const mod = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? 'Cmd' : 'Ctrl';
    // the csTimer keys grouped by the turn they do, e.g. "R: I"
    const groups = {};
    Object.entries(CSTIMER).forEach(([code, t]) => { (groups[t] = groups[t] || []).push(KEY_LABEL(code)); });
    // shown as one compact grid (the same look as the key map under the turn buttons)
    const csGrid = `<div class="keymap kd-grid">${Object.entries(groups).map(([t, keys]) =>
      `<span>${keys.map(k => `<kbd>${esc(k)}</kbd>`).join('')}<b class="mono">${esc(t)}</b></span>`).join('')}</div>`;
    $('keysDialogBody').innerHTML =
      section('Simple view: Letters layout', [
        row([['U'], ['R'], ['F'], ['D'], ['L'], ['B']], 'Turn that side clockwise'),
        row([['Shift', 'R']], 'Turn the other way (works with every letter)'),
        row([['M'], ['E'], ['S']], 'Turn a middle slice'),
        row([['X'], ['Y'], ['Z']], 'Turn the whole cube'),
        row([['2']], 'Make your last turn a half turn'),
        row([['Backspace']], 'Undo the last turn')
      ], keyLayout === 'letters' ? 'in use' : '') +
      section('Simple view: csTimer layout', [
        row([['2']], 'Make your last turn a half turn'),
        row([['Backspace']], 'Undo the last turn'),
        csGrid
      ], keyLayout === 'cstimer' ? 'in use' : '') +
      section('Code view', [
        row([[mod, 'Enter']], 'Play the program, or pause it'),
        row([[mod, 'Shift', 'Enter']], 'Skip to the end'),
        row([[mod, 'S']], 'Save the program as a .kubus file'),
        row([[mod, 'O']], 'Open a .kubus file'),
        row([['Tab']], 'Type two spaces in the editor')
      ]) +
      section('Anywhere', [
        row([['←'], ['→']], 'Switch between the tabs under the cube (when a tab is selected)'),
        row([['←'], ['→'], ['Esc']], 'During the tour: back, next, and end the tour'),
        row([['Esc']], 'Close this list')
      ]) +
      '<p class="kd-note">Switch between the two simple view layouts in the Keyboard box under the turn buttons.</p>';
  }
  // Opens the list. showModal() puts it on top and keeps focus inside it.
  function openShortcuts() {
    renderShortcuts();
    const d = $('keysDialog');
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    $('keysDialogClose').focus();
  }
  const closeShortcuts = () => { const d = $('keysDialog'); if (typeof d.close === 'function') d.close(); else d.removeAttribute('open'); };
  $('btnKeys').addEventListener('click', openShortcuts);
  $('keysDialogClose').addEventListener('click', closeShortcuts);
  // a click on the dark area around the list (the dialog itself, not its content) closes it
  $('keysDialog').addEventListener('click', e => { if (e.target === $('keysDialog')) closeShortcuts(); });

  // ------------------------------------------------------------ code view shortcuts
  // Cmd on a Mac, Ctrl elsewhere. They work while typing in the editor too.
  //   Cmd/Ctrl + Enter          play, or pause if it is playing
  //   Cmd/Ctrl + Shift + Enter  skip to the end
  //   Cmd/Ctrl + S              save the program as a .kubus file (instead of saving the web page)
  //   Cmd/Ctrl + O              open a .kubus file
  document.addEventListener('keydown', e => {
    // only in the code view, only with Cmd or Ctrl, and not while the tour is open
    if (mode !== 'code' || !(e.metaKey || e.ctrlKey) || e.altKey || !$('tour').hidden || $('keysDialog').open || $('glossDialog').open) return;
    // one function per key; null = not one of ours, so the browser handles it as usual
    const key = e.key.toLowerCase();
    const action = key === 'enter' ? (e.shiftKey ? showFinal : () => (playing ? pause() : play()))
      : key === 's' && !e.shiftKey ? saveProgram
      : key === 'o' && !e.shiftKey ? () => $('openFile').click()
      : null;
    if (!action) return;
    // stop the browser's own shortcut (save page, open file, new line)
    e.preventDefault();
    // holding a key down would repeat it many times; only act once
    if (!e.repeat) action();
  });

  // ------------------------------------------------------------ share link
  // The program can travel in the URL: index.html#p=<program>. Opening such a link loads the program.
  const SHARE_PREFIX = 'p=';
  // Reads a program from the URL, or returns null if the URL does not carry one.
  function programFromHash() {
    const h = location.hash.slice(1);
    if (!h.startsWith(SHARE_PREFIX)) return null;
    // a broken link (bad % codes) is ignored instead of crashing the page
    try { return decodeURIComponent(h.slice(SHARE_PREFIX.length)); } catch (err) { return null; }
  }
  // Puts the program in the URL and copies the link. Shows the result on the button for 2 seconds.
  function shareProgram() {
    const btn = $('btnShare'), label = 'Copy share link';
    const say = text => { btn.textContent = text; setTimeout(() => { btn.textContent = label; }, 2000); };
    const url = location.href.split('#')[0] + '#' + SHARE_PREFIX + encodeURIComponent(src.value);
    // very long links do not work in every browser or chat app
    if (url.length > 8000) { say('Program too long to share'); return; }
    // update the address bar without adding a history entry (so Back still works as before)
    try { history.replaceState(null, '', url); } catch (err) { /* file:// in some browsers */ }
    // copy it; if the browser blocks the clipboard, the link is still in the address bar
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => say('Link copied'), () => say('Copy it from the address bar'));
    } else say('Copy it from the address bar');
  }
  $('btnShare').addEventListener('click', shareProgram);

  // the browser's back/forward buttons change the URL hash: switch view to match
  addEventListener('hashchange', () => {
    const h = location.hash.slice(1);
    if ((h === 'code' || h === 'simple') && h !== mode) setMode(h, true);
    // a share link pasted into the address bar of an open page
    const shared = programFromHash();
    if (shared !== null && shared !== src.value) { setSource(shared); if (mode !== 'code') setMode('code', true); }
  });

  // The buttons of the simple view (and the "Show the code" button).
  $('btnMode').addEventListener('click', () => setMode(mode === 'simple' ? 'code' : 'simple'));
  // "See the program": open the code view at Step by step
  $('sSeeCode').addEventListener('click', () => { setMode('code'); selectTab($('tab-trace')); });
  $('sPlay').addEventListener('click', () => (playing ? pause() : play()));
  $('sSkip').addEventListener('click', showFinal);
  $('sView').addEventListener('click', () => view.resetView());
  $('sUndo').addEventListener('click', undoLast);
  $('sTidy').addEventListener('click', tidy);
  $('sBack').addEventListener('click', rewind);
  $('sSolve').addEventListener('click', () => solveWith(method));
  // picking a method
  $('methodPick').addEventListener('click', e => {
    // the button that was clicked
    const b = e.target.closest('[data-method]');
    if (!b) return;
    // remember the choice
    method = b.dataset.method;
    try { localStorage.setItem('kubus-method', method); } catch (err) { /* ignore */ }
    renderMethodPick();
  });
  // Watch/Replay in the comparison list
  $('compareList').addEventListener('click', e => { const b = e.target.closest('[data-play-method]'); if (b) solveWith(b.dataset.playMethod); });
  // "See the solution as a program": open the code view at Messages, where the expect results are
  $('resultCode').addEventListener('click', () => { setMode('code'); selectTab($('tab-msg')); });
  // Replay on a stage
  $('resultSteps').addEventListener('click', e => { const b = e.target.closest('[data-replay]'); if (b) replayStage(b.dataset.replay); });
  // Build the solvers' tables in small pieces while the page is idle.
  // build one table, wait, build the next... so the page never freezes
  (function warm(i) {
    // the list of build steps from methods.js
    const steps = Methods.warmSteps;
    // all built
    if (i >= steps.length) { ready = true; return; }
    // the first one waits 1.2 s so the page can finish loading first
    setTimeout(() => { try { steps[i](); } catch (err) { /* built on first use instead */ } warm(i + 1); }, i ? 250 : 1200);
  })(0);
  // Start over: an empty program (a solved cube)
  $('sClear').addEventListener('click', () => { setSource(''); toast('Started over with a solved cube.'); });
  // a face button: add its turn
  $('pad').addEventListener('click', e => { const b = e.target.closest('[data-turn]'); if (b) appendMove(b.dataset.turn); });
  $('moreTurns').addEventListener('click', e => { const b = e.target.closest('[data-turn]'); if (b) appendMove(b.dataset.turn); });
  // a recipe button: load its program and play it
  $('recipes').addEventListener('click', e => {
    const b = e.target.closest('[data-recipe]');
    if (!b) return;
    // the recipe that was clicked
    const r = RECIPES[parseInt(b.dataset.recipe, 10)];
    setSource(r.source());
    toast(`Playing "${r.title}".`);
    play();
  });
  // Hides the welcome card and remembers it, like the intro strip in the code view.
  const hideWelcome = () => { $('sWelcome').hidden = true; try { localStorage.setItem('kubus-welcome-hidden', '1'); } catch (err) { /* ignore */ } };
  // the Hide button
  $('sWelcomeClose').addEventListener('click', hideWelcome);
  // keep it hidden if it was hidden on an earlier visit
  try { if (localStorage.getItem('kubus-welcome-hidden') === '1') $('sWelcome').hidden = true; } catch (err) { /* ignore */ }

  // ------------------------------------------------------------ start
  // The program shown at the start: just two comment lines
  // (or the program from a share link, if the page was opened with one)
  const sharedAtStart = programFromHash();
  src.value = sharedAtStart !== null ? sharedAtStart : '// This is the program behind the simple view.\n// Tap buttons there, or type here, or pick an example above.\n';
  src.setSelectionRange(0, 0);
  // the default list in Check algorithms (from examples.js)
  $('algset').value = window.KUBUS_ALGSET;
  // set the turn speed from the slider
  applySpeed();
  // the grammar tab never changes, so it is drawn once
  renderGrammar();
  // check the default algorithm list
  renderAlgCheck();
  // first compile
  compileNow();
  updateCursor();
  // draw the method buttons and keyboard help
  renderMethodPick();
  renderKeys();
  // open the view named in the URL (#code), otherwise the simple view
  // (a share link always opens the code view, where the program can be read)
  setMode(location.hash.slice(1) === 'code' || sharedAtStart !== null ? 'code' : 'simple', true);
// run the function right away
})();