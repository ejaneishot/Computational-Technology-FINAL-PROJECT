/*
 * Kubus Studio: the GUI. It talks to the compiler only through
 * Kubus.compile(), Kubus.checkAlgs(), Kubus.speedTest(), Kubus.metrics()
 * and Kubus.grammar, so js/kubus.js can be swapped for your group's own
 * compiler without touching this file.
 */
(function () {
  'use strict';

  const K = window.Kubus, Cube = window.Cube, EXAMPLES = window.KUBUS_EXAMPLES;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const plural = (n, word, many) => `${n} ${n === 1 ? word : (many || word + 's')}`;
  const LINE_PX = 20;

  const src = $('source'), hl = $('highlight'), gutter = $('gutter');
  const view = window.CubeView($('cubeCanvas'));
  let result = null, timer = null, traceTimer = null;
  let steps = [], cursor = 0, playing = false, playingLine = 0, totalMoves = 0;
  let traceLine = 0, pinnedTrace = 0;

  // ------------------------------------------------------------ highlighting
  const KW = new Set(['let', 'apply', 'expect', 'reset']);
  const STATES = new Set(K.STATES);
  const SRC_RE = /(\/\/[^\n]*)|([URFDLB]w?\d*['’]?|[MES]\d*['’]?)|([a-z_][a-z0-9_]*['’]?)|(\d+)|(['’])|([()[\],:=])/g;
  const moveClass = t => ('URFDLB'.includes(t[0]) ? `mv-${t[0]}` : 'urfdlb'.includes(t[0]) ? `mv-${t[0].toUpperCase()}` : 'mv-other');
  const moveSpan = name => `<span class="${moveClass(name)}">${esc(name)}</span>`;
  const moveChips = (moves, max = 80) => {
    if (!moves.length) return '';
    const shown = moves.slice(0, max).map(m => { const n = Cube.moveName(m); return `<span class="mchip ${moveClass(n)}">${esc(n)}</span>`; }).join('');
    return `<div class="mchips">${shown}${moves.length > max ? `<span class="mchip more">+${moves.length - max} more</span>` : ''}</div>`;
  };

  // Plain-language names for moves, used by the simple view.
  const FACE_PLAIN = { U: 'Top', D: 'Bottom', R: 'Right', L: 'Left', F: 'Front', B: 'Back' };
  function friendly(mv) {
    const n = Cube.moveName(mv), base = n.replace(/[2']/g, '');
    const arrow = n.endsWith('2') ? '×2' : n.endsWith("'") ? '↺' : '↻';
    let word, colour = '#8b93a3';
    if (FACE_PLAIN[base]) { word = FACE_PLAIN[base]; colour = Cube.COLOR[base]; }
    else if ('udlrfb'.includes(base)) { word = `${FACE_PLAIN[base.toUpperCase()]} two layers`; colour = Cube.COLOR[base.toUpperCase()]; }
    else if ('MES'.includes(base)) word = 'Middle slice';
    else word = 'Whole cube';
    return { word, arrow, colour, notation: n, text: `${word} ${arrow}` };
  }
  const fchip = mv => { const f = friendly(mv); return `<span class="fchip" title="${esc(f.text)}"><i style="background:${f.colour}"></i><b>${esc(f.notation)}</b></span>`; };
  const turnWords = mv => { const f = friendly(mv); return `${f.notation} (${f.text})`; };
  const PLAIN_STATE = Object.fromEntries(Object.entries(Cube.CHECKS).map(([k, c]) => [k, c.plain]));

  function highlightLine(line) {
    let out = '', last = 0, m;
    SRC_RE.lastIndex = 0;
    while ((m = SRC_RE.exec(line))) {
      out += esc(line.slice(last, m.index));
      const t = esc(m[0]);
      if (m[1]) out += `<span class="t-comment">${t}</span>`;
      else if (m[2]) out += `<span class="${moveClass(m[2])}">${t}</span>`;
      else if (m[3]) {
        const word = m[3].replace(/['’]$/, '');
        const cls = KW.has(word) ? 't-kw' : STATES.has(word) ? 't-state' : /^[udlrfbxyz]\d*$/.test(word) ? moveClass(word) : 't-name';
        out += `<span class="${cls}">${t}</span>`;
      } else if (m[4]) out += `<span class="t-num">${t}</span>`;
      else out += `<span class="t-op">${t}</span>`;
      last = m.index + m[0].length;
    }
    return out + esc(line.slice(last));
  }

  // ------------------------------------------------------------ editor
  function lineMarks() {
    const rank = { err: 3, warn: 2, pass: 1 }, map = new Map();
    if (!result) return map;
    for (const d of result.diagnostics) {
      const cls = d.severity === 'error' ? 'err' : d.severity === 'warning' ? 'warn' : d.severity === 'pass' ? 'pass' : null;
      if (cls && rank[cls] > (rank[map.get(d.line)] || 0)) map.set(d.line, cls);
    }
    return map;
  }
  function renderEditor() {
    const lines = src.value.split('\n'), marks = lineMarks();
    hl.innerHTML = lines.map((l, i) => {
      const mk = marks.get(i + 1);
      return `<div class="${mk === 'pass' ? '' : mk || ''}">${highlightLine(l)}</div>`;
    }).join('');
    gutter.innerHTML = lines.map((_, i) => `<div class="${marks.get(i + 1) || ''}">${i + 1}</div>`).join('');
    playingLine = 0;
    markTraced(traceLine);
    syncScroll();
  }
  function syncScroll() { hl.scrollTop = src.scrollTop; hl.scrollLeft = src.scrollLeft; gutter.scrollTop = src.scrollTop; }
  const currentLine = () => src.value.slice(0, src.selectionStart).split('\n').length;
  function updateCursor() { $('cursorPos').textContent = `Line ${currentLine()}`; }
  function jumpTo(line) {
    const lines = src.value.split('\n');
    let start = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) start += lines[i].length + 1;
    src.focus();
    src.setSelectionRange(start, start + (lines[line - 1] || '').length);
    src.scrollTop = Math.max(0, (line - 5) * LINE_PX);
    syncScroll(); updateCursor();
    const row = hl.children[line - 1];
    if (row) { row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 900); }
  }
  function markTraced(line) {
    [...hl.querySelectorAll('.traced')].forEach(el => el.classList.remove('traced'));
    if (line && hl.children[line - 1]) hl.children[line - 1].classList.add('traced');
  }
  function showLine(line) {
    if (playingLine) {
      hl.children[playingLine - 1] && hl.children[playingLine - 1].classList.remove('playing');
      gutter.children[playingLine - 1] && gutter.children[playingLine - 1].classList.remove('playing');
    }
    playingLine = line;
    if (!line) return;
    hl.children[line - 1] && hl.children[line - 1].classList.add('playing');
    gutter.children[line - 1] && gutter.children[line - 1].classList.add('playing');
    const top = (line - 1) * LINE_PX;
    if (top < src.scrollTop || top > src.scrollTop + src.clientHeight - 3 * LINE_PX) {
      src.scrollTop = Math.max(0, top - 4 * LINE_PX);
      syncScroll();
    }
  }

  // ------------------------------------------------------------ compile
  function compileNow() {
    result = K.compile(src.value);
    view.stop();
    playing = false;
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
  function scheduleCompile() { clearTimeout(timer); renderEditor(); timer = setTimeout(compileNow, 180); }

  function setStage(name, state, info) {
    const el = document.querySelector(`.stage[data-stage="${name}"]`);
    el.className = `stage ${state}`;
    el.querySelector('.stage-info').textContent = info;
  }
  function renderPipeline() {
    const c = result.counts, d = result.diagnostics;
    setStage('lexer', c.lexer ? 'err' : 'ok', c.lexer ? plural(c.lexer, 'error') : plural(result.tokens.length, 'token'));
    setStage('parser', c.parser ? 'err' : 'ok', c.parser ? plural(c.parser, 'error') : plural(result.ast.stmts.length, 'line') + ' read');
    const ce = d.filter(x => x.stage === 'checker' && x.severity === 'error').length;
    const cw = d.filter(x => x.stage === 'checker' && x.severity === 'warning').length;
    setStage('checker', ce ? 'err' : cw ? 'warn' : 'ok', ce ? plural(ce, 'error') : cw ? plural(cw, 'warning') : 'no mistakes');
    setStage('optimizer', 'ok', `${c.rawMoves} → ${c.optMoves} moves`);
    $('tab-msg').innerHTML = 'Messages' + (c.errors ? `<span class="count err">${c.errors}</span>` : c.warnings ? `<span class="count warn">${c.warnings}</span>` : '');
  }

  // ------------------------------------------------------------ step by step
  const NET_OFFSET = { U: [3, 0], L: [0, 3], F: [3, 3], R: [6, 3], B: [9, 3], D: [3, 6] };
  const NET_POS = Cube.locations.map(l => {
    const [x, y, z] = l.pos;
    const rc = { U: [z + 1, x + 1], F: [1 - y, x + 1], R: [1 - y, 1 - z], B: [1 - y, 1 - x], L: [1 - y, z + 1], D: [1 - z, x + 1] }[l.face];
    const [oc, or] = NET_OFFSET[l.face];
    return [or + rc[0] + 1, oc + rc[1] + 1];
  });
  function netHtml(state, caption) {
    const cells = NET_POS.map(([r, c], i) => `<i style="grid-row:${r};grid-column:${c};background:${Cube.COLOR[Cube.FACES[state[i]]]}"></i>`).join('');
    return `<figure class="net-fig"><div class="net" role="img" aria-label="${esc(caption)}: the cube unfolded flat">${cells}</div><figcaption>${esc(caption)}</figcaption></figure>`;
  }

  const TOKEN_WORD = t => (KW.has(t.kind) || STATES.has(t.kind) ? 'keyword' : t.kind === 'MOVE' ? 'move' : t.kind === 'IDENT' ? 'name'
    : t.kind === 'INT' ? 'number' : t.kind === 'PRIME' ? 'reverse' : t.kind === 'BADMOVE' ? 'not a move' : 'symbol');
  const FACE_WORD = { U: 'top', D: 'bottom', R: 'right', L: 'left', F: 'front', B: 'back' };

  function describeMove(name) {
    const base = name.replace(/[\d']/g, ''), suffix = name.slice(base.length);
    const how = suffix.includes('2') ? 'half a turn' : suffix.includes("'") ? 'a quarter turn anticlockwise' : 'a quarter turn clockwise';
    const letter = base[0];
    if ('URFDLB'.includes(letter) && base.length === 1) return `<code>${esc(name)}</code> turns the ${FACE_WORD[letter]} face ${how}`;
    if ('urfdlb'.includes(letter) || base.endsWith('w')) return `<code>${esc(name)}</code> turns the ${FACE_WORD[letter.toUpperCase()]} two layers ${how}`;
    if ('MES'.includes(letter)) return `<code>${esc(name)}</code> turns a middle slice ${how}`;
    return `<code>${esc(name)}</code> turns the whole cube ${how}`;
  }

  // Plain-language notes for the structure found in one line.
  function explainNode(node, lets) {
    const notes = new Map(), moves = new Set();
    (function walk(n) {
      if (!n) return;
      switch (n.type) {
        case 'Move': moves.add(n.text); break;
        case 'Ref': {
          const d = lets.get(n.name);
          notes.set('ref:' + n.name, d
            ? `<code>${esc(n.name)}</code> is a name from line ${d.line}. It stands for ${plural(d.moves.length, 'move')}.`
            : `<code>${esc(n.name)}</code> is not defined anywhere.`);
          break;
        }
        case 'Inverse': notes.set('inv', `A <code>'</code> after a name or brackets means <em>do it backwards</em>: reverse the order and undo every move.`); walk(n.body); break;
        case 'Repeat': notes.set('rep' + n.count, `<code>( )${n.count}</code> repeats what is inside ${n.count} times.`); walk(n.body); break;
        case 'Group': walk(n.body); break;
        case 'Comm': notes.set('comm', '<code>[A, B]</code> is a commutator: do A, then B, then undo A, then undo B.'); walk(n.a); walk(n.b); break;
        case 'Conj': notes.set('conj', '<code>[A: B]</code> is a conjugate: do A, then B, then undo A.'); walk(n.a); walk(n.b); break;
        case 'Seq': n.items.forEach(walk); break;
      }
    })(node);
    const moveNotes = [...moves].slice(0, 4).map(describeMove);
    if (moves.size > 4) moveNotes.push(`…and ${moves.size - 4} more kinds of move. See the Notation tab.`);
    return { structure: [...notes.values()], moves: moveNotes };
  }

  function stateAt(line, after) {
    let s = Cube.solved();
    for (const ev of result.timeline) {
      if (ev.line > line || (ev.line === line && !after)) break;
      if (ev.type === 'reset') s = Cube.solved();
      else if (ev.type === 'apply') s = Cube.applyAll(s, ev.opt);
    }
    return s;
  }

  function usesOf(name) {
    const lines = [];
    for (const s of result.ast.stmts) {
      const found = (function has(n) {
        if (!n) return false;
        if (n.type === 'Ref' && n.name === name) return true;
        return (n.items || []).some(has) || ['body', 'a', 'b'].some(k => n[k] && has(n[k])) || (n.alg ? has(n.alg) : false);
      })(s.alg || null);
      if (found && s.line !== undefined) lines.push(s.line);
    }
    return lines;
  }

  function step(num, title, tech, body, cls) {
    return `<li class="tstep ${cls || ''}"><span class="tstep-num">${num}</span><div><h3>${title}<span>${tech}</span></h3>${body}</div></li>`;
  }

  function renderTrace() {
    const stmts = result.ast.stmts;
    const want = pinnedTrace || currentLine();
    let stmt = stmts.find(s => s.line === want);
    let note = '';
    if (!stmt) {
      stmt = stmts.find(s => s.type === 'Apply') || stmts[0];
      if (stmt) note = `<p class="trace-note">Line ${want} has no instruction (it's a note or blank), so this shows line ${stmt.line}. Click any line in the editor to see it here.</p>`;
    }
    const chips = stmts.filter(s => s.type !== 'Reset').map(s =>
      `<button type="button" data-trace="${s.line}" aria-current="${stmt && s.line === stmt.line}">${s.line} ${s.type.toLowerCase()}</button>`).join('');
    if (!stmt) {
      traceLine = 0; markTraced(0);
      $('view-trace').innerHTML = `<h2>Step by step</h2><div class="empty">Write a line such as <span class="mono">apply R U R' U'</span> and it will be explained here.</div>`;
      return;
    }
    traceLine = stmt.line;
    markTraced(traceLine);
    const lineText = src.value.split('\n')[stmt.line - 1] || '';
    let html = `<div class="trace-head"><h2>Step by step: how line ${stmt.line} compiles</h2>
      <div class="trace-line"><span class="ln">${stmt.line}</span>${highlightLine(lineText)}</div>
      ${note}<div class="line-chips">Other lines: ${chips}</div></div><ol class="tsteps">`;

    const toks = result.tokens.filter(t => t.line === stmt.line);
    const tokHtml = `<p>The lexer splits the line into <strong>tokens</strong>, the words of the language. Spaces and <code>//</code> notes are dropped.</p>
      <div class="tok-row">${toks.map(t => `<span class="tok"><code class="${t.kind === 'MOVE' ? moveClass(t.text) : ''}">${esc(t.text)}</code><small>${TOKEN_WORD(t)}</small></span>`).join('')}</div>`;
    html += step(1, 'Read the words', 'lexer', tokHtml);

    const problems = result.diagnostics.filter(d => d.line === stmt.line && d.severity === 'error');
    if (problems.length) {
      html += step(2, 'This line has a problem', 'stopped here',
        `<ul class="explain">${problems.map(p => `<li>${esc(p.message)}</li>`).join('')}</ul><p style="margin-top:8px">Fix it on the left and the remaining steps will appear.</p>`, 'problem');
      $('view-trace').innerHTML = html + '</ol>';
      return;
    }

    if (stmt.type === 'Apply' || stmt.type === 'Let') {
      const ex = explainNode(stmt.alg, result.lets);
      const structure = ex.structure.length ? `<ul class="explain">${ex.structure.map(s => `<li>${s}</li>`).join('')}</ul>` : '<p>Just a list of moves, with no names, brackets or repeats.</p>';
      html += step(2, 'Work out the structure', 'parser',
        `<p>The parser checks the words are in a valid order and builds a <strong>tree</strong> from them.</p>${structure}
         <ul class="tree mini-tree">${algNode(stmt.alg)}</ul>`);
    }

    if (stmt.type === 'Apply') {
      const idx = result.applies.findIndex(a => a.line === stmt.line);
      const ap = result.applies[idx];
      const ex = explainNode(stmt.alg, result.lets);
      html += step(3, 'Expand into plain moves', 'expander',
        `<p>Names, repeats and brackets are replaced by the moves they stand for: <strong>${plural(ap.raw.length, 'move')}</strong>.</p>${moveChips(ap.raw) || '<p class="muted">No moves.</p>'}
         ${ex.moves.length ? `<ul class="explain">${ex.moves.map(m => `<li>${m}</li>`).join('')}</ul>` : ''}`);
      const saved = ap.raw.length - ap.opt.length;
      const why = !ap.raw.length ? 'There were no moves to shorten.'
        : !ap.opt.length ? `Every move was cancelled by its reverse, so this line does nothing: <strong>${ap.raw.length} → 0 moves</strong>.`
        : saved ? `<strong>${ap.raw.length} → ${ap.opt.length} moves.</strong> ${ap.cancelled ? `${plural(ap.cancelled, 'pair')} of opposite turns cancelled out (like <code>U' U</code>). ` : ''}${ap.merged ? `${plural(ap.merged, 'pair')} of turns on the same face merged (like <code>R R</code> → <code>R2</code>).` : ''}`
        : 'Nothing to remove: every move is needed.';
      html += step(4, 'Remove wasted moves', 'optimizer', `<p>${why}</p>${moveChips(ap.opt)}`, saved > 0 ? 'good' : '');
      const before = stateBeforeApply(idx), after = Cube.applyAll(before, ap.opt);
      html += step(5, 'Run it on the cube', 'evaluation',
        `<p>The moves are played on the cube. Here it is unfolded flat, before and after this line.</p>
         <div class="nets">${netHtml(before, 'Before line ' + stmt.line)}<span class="arrow" aria-hidden="true">→</span>${netHtml(after, 'After line ' + stmt.line)}</div>
         <button type="button" class="btn" data-play-apply="${idx}">Play this line on the 3D cube</button>`);
    } else if (stmt.type === 'Let') {
      const d = result.lets.get(stmt.name);
      const uses = usesOf(stmt.name);
      html += step(3, `Remember the name ${esc(stmt.name)}`, 'checker',
        `<p><code>${esc(stmt.name)}</code> now stands for <strong>${plural(d ? d.moves.length : 0, 'move')}</strong>. Nothing happens to the cube yet.</p>${moveChips(d ? d.moves : [])}
         <p style="margin-top:8px">${uses.length ? `It is used on ${uses.length === 1 ? 'line' : 'lines'} ${uses.join(', ')}.` : 'It is not used anywhere yet, so the checker shows a warning.'}</p>`);
    } else if (stmt.type === 'Expect') {
      const ev = result.timeline.find(e => e.type === 'expect' && e.line === stmt.line);
      const what = { cross: 'the four bottom edges form a finished cross', solved: 'every face is one colour', f2l: 'the bottom two layers are finished', oll: 'the bottom two layers are finished and the top face is one colour' }[stmt.state] || Cube.CHECKS[stmt.state].label;
      html += step(2, `Check the cube: is it ${stmt.state}?`, 'checker',
        `<p><code>expect ${stmt.state}</code> checks that ${what}, using the cube as it is at this line.</p>
         <div class="nets">${netHtml(stateAt(stmt.line, true), 'The cube at line ' + stmt.line)}</div>
         <p class="${ev && ev.pass ? 'verdict-pass' : 'verdict-fail'}">${ev && ev.pass ? 'It holds.' : 'It does not hold. See Messages for details.'}</p>`, ev && ev.pass ? 'good' : 'problem');
    } else if (stmt.type === 'Reset') {
      html += step(2, 'Back to solved', 'evaluation', '<p><code>reset</code> puts the cube back to solved, so the next lines start from a fresh cube.</p>');
    }
    $('view-trace').innerHTML = html + '</ol>';
  }
  function scheduleTrace() {
    clearTimeout(traceTimer);
    traceTimer = setTimeout(() => { if (!pinnedTrace && currentLine() !== traceLine) renderTrace(); }, 120);
  }

  // ------------------------------------------------------------ messages
  const SEV = { error: ['err', 'Error'], warning: ['warn', 'Warning'], info: ['info', 'Note'], pass: ['pass', 'OK'] };
  function renderMessages() {
    const ds = result.diagnostics;
    const n = sev => ds.filter(d => d.severity === sev).length;
    const pills = [
      n('error') ? `<span class="pill err">${plural(n('error'), 'error')}</span>` : '',
      n('warning') ? `<span class="pill warn">${plural(n('warning'), 'warning')}</span>` : '',
      n('pass') ? `<span class="pill ok">${plural(n('pass'), 'check')} passed</span>` : '',
      n('info') ? `<span class="pill info">${plural(n('info'), 'note')}</span>` : ''
    ].join('');
    let html = `<div class="msg-head"><div><h2>Messages</h2>
      <p class="sub">Mistakes, warnings, and the result of every <span class="mono">expect</span> check. Click one to jump to its line.</p></div>
      <div class="pills">${pills}</div></div>`;
    html += ds.length
      ? '<ul class="messages">' + ds.map(d => {
          const [cls, label] = SEV[d.severity];
          return `<li><button type="button" class="msg ${cls}" data-line="${d.line}">
            <span class="msg-line">L${d.line}</span><span class="msg-kind">${label}</span>
            <span class="msg-text">${esc(d.message)}<span class="msg-stage">found by the ${d.stage}, line ${d.line}</span></span>
          </button></li>`;
        }).join('') + '</ul>'
      : '<div class="empty">No messages: no mistakes found. Add an <span class="mono">expect solved</span> line to check the cube.</div>';
    $('view-msg').innerHTML = html;
  }

  // ------------------------------------------------------------ moves
  const seqHtml = moves => (moves.length ? `<span class="seq">${moves.map(m => moveSpan(Cube.moveName(m))).join(' ')}</span>` : '<span class="seq none">nothing: every move cancels out</span>');
  function renderMoves() {
    const a = result.applies;
    if (!a.length) { $('view-moves').innerHTML = '<h2>Moves</h2><div class="empty">No <span class="mono">apply</span> lines yet.</div>'; return; }
    const saved = result.counts.rawMoves - result.counts.optMoves;
    let html = `<h2>Moves: before and after the optimizer</h2><p class="sub">For every <span class="mono">apply</span> line: the moves you wrote, then the shorter list that actually runs. HTM counts face turns, the usual way speedcubers count moves.</p>
      <div class="pills" style="margin-bottom:12px"><span class="pill">${plural(result.counts.rawMoves, 'move')} written</span><span class="pill ok">${plural(result.counts.optMoves, 'move')} after optimizing</span>${saved ? `<span class="pill info">${saved} saved</span>` : ''}</div>`;
    html += a.map((ap, i) => {
      const m = K.metrics(ap.opt);
      return `<div class="apply-card">
        <div class="apply-head">
          <button type="button" class="link-btn" data-line="${ap.line}">Line ${ap.line}</button>
          <span class="grow muted">${ap.raw.length === ap.opt.length ? 'nothing removed' : `${ap.raw.length - ap.opt.length} removed`}</span>
          <span class="pill">HTM ${m.htm}</span>
          <button type="button" class="link-btn" data-play-apply="${i}" ${ap.opt.length || ap.raw.length ? '' : 'disabled'}>Play this line</button>
        </div>
        <div class="apply-row"><span class="label">You wrote (${ap.raw.length})</span>${seqHtml(ap.raw)}</div>
        <div class="apply-row"><span class="label">Runs (${ap.opt.length})</span>${seqHtml(ap.opt)}</div>
      </div>`;
    }).join('');
    $('view-moves').innerHTML = html;
  }

  // ------------------------------------------------------------ tokens
  function renderTokens() {
    const rows = result.tokens.map(t => {
      const kind = KW.has(t.kind) || STATES.has(t.kind) ? 'KEYWORD' : t.kind;
      const cls = kind === 'KEYWORD' ? 'keyword' : t.kind === 'INT' ? 'number' : t.kind === 'IDENT' ? 'name' : 'op';
      const text = t.kind === 'MOVE' ? moveSpan(t.text) : `<span class="mono">${esc(t.text)}</span>`;
      return `<tr><td class="mono">${t.line}:${t.col}</td><td><span class="kind ${cls}">${kind}</span></td><td class="mono">${text}</td></tr>`;
    }).join('');
    $('view-tokens').innerHTML = `<h2>Tokens</h2>
      <p class="sub">Stage 1 output: ${plural(result.tokens.length, 'token')}. The lexer is a hand-built DFA that always takes the longest match, so moves written together, like <span class="mono">RUR'U'</span>, still become four tokens.</p>
      <div class="table-wrap"><table><thead><tr><th>Line:Col</th><th>Kind</th><th>Text</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  // ------------------------------------------------------------ syntax tree
  function algNode(n) {
    switch (n.type) {
      case 'Seq': return n.items.length === 1 ? algNode(n.items[0]) : `<li><span class="node-kw">sequence</span><span class="node-note">${plural(n.items.length, 'part')}</span><ul>${n.items.map(algNode).join('') || '<li class="muted">empty</li>'}</ul></li>`;
      case 'Move': return `<li>${moveSpan(n.text)}</li>`;
      case 'Bad': return '<li class="muted">(not a move)</li>';
      case 'Ref': return `<li><span class="node-name">${esc(n.name)}</span><span class="node-note">a name from let</span></li>`;
      case 'Group': return `<li><span class="node-kw">( )</span><span class="node-note">group</span><ul>${algNode(n.body)}</ul></li>`;
      case 'Inverse': return `<li><span class="node-kw">'</span><span class="node-note">backwards</span><ul>${algNode(n.body)}</ul></li>`;
      case 'Repeat': return `<li><span class="node-kw">× ${n.count}</span><span class="node-note">repeat</span><ul>${algNode(n.body)}</ul></li>`;
      case 'Comm': return `<li><span class="node-kw">[A, B]</span><span class="node-note">commutator: A B A' B'</span><ul>${algNode(n.a)}${algNode(n.b)}</ul></li>`;
      case 'Conj': return `<li><span class="node-kw">[A: B]</span><span class="node-note">conjugate: A B A'</span><ul>${algNode(n.a)}${algNode(n.b)}</ul></li>`;
    }
    return '';
  }
  function renderAst() {
    const cards = result.ast.stmts.map(s => {
      let head, body = '';
      if (s.type === 'Let') { head = `<span class="node-kw">let</span> <span class="node-name">${esc(s.name)}</span>`; body = `<ul>${algNode(s.alg)}</ul>`; }
      else if (s.type === 'Apply') { head = '<span class="node-kw">apply</span>'; body = `<ul>${algNode(s.alg)}</ul>`; }
      else if (s.type === 'Expect') head = `<span class="node-kw">expect</span> <span class="t-state">${s.state}</span>`;
      else head = '<span class="node-kw">reset</span>';
      return `<div class="tree-card"><ul class="tree"><li>${head}<span class="node-note">line ${s.line}</span>${body}</li></ul></div>`;
    }).join('');
    $('view-ast').innerHTML = `<h2>Syntax tree</h2><p class="sub">Stage 2 output: the structure the recursive descent parser built, one card per line. Brackets stay as single nodes until they are expanded into moves.</p>${cards || '<div class="empty">Nothing parsed yet.</div>'}`;
  }

  // ------------------------------------------------------------ grammar
  function renderGrammar() {
    const g = K.grammar, set = s => esc([...s].join(', '));
    const rows = g.order.map(A => `<tr><td class="mono">${A}</td><td class="set">${set(g.first[A])}</td><td class="set">${set(g.follow[A])}</td></tr>`).join('');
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
  function renderAlgCheck() {
    const rows = K.checkAlgs($('algset').value);
    const ok = rows.filter(r => r.ok).length, bad = rows.length - ok;
    const body = rows.map(r => `<tr class="${r.ok ? '' : 'bad'}">
        <td class="mono">${esc(r.name)}</td><td class="mono">${esc(r.cls || '')}</td>
        <td class="num mono">${r.htm === undefined ? '' : r.htm}</td>
        <td><span class="result ${r.ok ? 'ok' : 'bad'}">${r.ok ? 'Pass' : 'Fail'}</span></td>
        <td>${esc(r.reason)}</td>
        <td>${r.htm === undefined ? '' : `<button type="button" class="link-btn" data-show-alg="${r.line}">Show</button>`}</td></tr>`).join('');
    $('algResults').innerHTML = rows.length
      ? `<div class="summary-line"><span class="pill ok">${ok} of ${rows.length} pass</span>${bad ? `<span class="pill err">${bad} fail</span>` : ''}</div>
         <div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th class="num">Moves</th><th>Result</th><th>Why</th><th></th></tr></thead><tbody>${body}</tbody></table></div>`
      : '<div class="empty">Add lines like <span class="mono">T | PLL | R U R\' U\' R\' F R2 U\' R\' U\' R U R\' F\'</span></div>';
  }
  function showAlg(lineNo) {
    const line = $('algset').value.split('\n')[lineNo - 1] || '';
    const parts = line.replace(/\/\/.*$/, '').split('|').map(s => s.trim());
    const r = K.compile(`apply ${parts[2] || ''}`);
    if (!r.applies.length || r.counts.errors) return;
    playMoves(Cube.solved(), r.applies[0].opt, `${parts[0]} (${parts[1]}) from a solved cube`, 0);
  }

  // ------------------------------------------------------------ playback
  function setStatus(main, move, cls, plain) {
    const el = $('playStatus');
    el.textContent = main;
    el.className = 'status-main' + (cls ? ' ' + cls : '');
    $('playMove').innerHTML = move || '';
    $('sStatus').textContent = plain === undefined ? '' : plain;
  }
  function updateButtons() {
    $('btnPlay').textContent = playing ? 'Pause' : 'Play';
    $('sPlay').textContent = playing ? 'Pause' : cursor > 0 && cursor < steps.length ? 'Continue' : 'Watch it from the start';
  }
  function updateBadge() {
    const wrong = Cube.CHECKS.solved.test(view.getState());
    const b = $('sBadge');
    b.textContent = wrong === 0 ? 'Solved' : `Mixed up: ${wrong} of 54 stickers out of place`;
    b.classList.toggle('mixed', wrong !== 0);
  }

  function buildSteps() {
    steps = [];
    let k = 0;
    const asWritten = $('asWritten').checked;
    for (const ev of result.timeline) {
      if (ev.type === 'reset') steps.push({ kind: 'reset', line: ev.line });
      else if (ev.type === 'expect') steps.push({ kind: 'expect', line: ev.line, state: ev.state, pass: ev.pass });
      else (asWritten ? ev.raw : ev.opt).forEach(m => steps.push({ kind: 'move', move: m, line: ev.line, k: ++k }));
    }
    totalMoves = k;
  }
  function showFinal() {
    view.stop();
    playing = false;
    cursor = steps.length;
    view.setState(result.finalState);
    showLine(0);
    setStatus('The cube after every line has run', totalMoves ? `${plural(totalMoves, 'move')} · press Play to watch` : '');
    updateButtons();
    updateBadge();
  }
  function jobFor(step, idx) {
    if (step.kind === 'move') {
      const name = Cube.moveName(step.move);
      return { type: 'move', move: step.move,
        before: () => { cursor = idx; showLine(step.line); setStatus(`Running line ${step.line}`, `move ${step.k} of ${totalMoves}<b>${esc(name)}</b>`, '', `Turn ${step.k} of ${totalMoves}: ${friendly(step.move).text}`); },
        done: () => { cursor = idx + 1; updateBadge(); } };
    }
    if (step.kind === 'reset') return { type: 'state', state: Cube.solved(), done: () => { cursor = idx + 1; showLine(step.line); setStatus(`Line ${step.line}: reset to solved`, '', '', 'Starting again from a solved cube'); updateBadge(); } };
    return { type: 'wait', ms: 800,
      before: () => { showLine(step.line); setStatus(`Line ${step.line}: is the cube ${step.state}? ${step.pass ? 'Yes' : 'No'}`, '', step.pass ? 'pass' : 'fail', `Check: is the cube ${PLAIN_STATE[step.state]}? ${step.pass ? 'Yes' : 'No'}`); },
      done: () => { cursor = idx + 1; } };
  }
  function play() {
    if (!steps.length) return;
    if (cursor >= steps.length) { cursor = 0; view.setState(Cube.solved()); }
    playing = true;
    updateButtons();
    const jobs = steps.slice(cursor).map((s, j) => jobFor(s, cursor + j));
    jobs.push({ type: 'wait', ms: 0, done: () => { playing = false; cursor = steps.length; showLine(0); setStatus('Finished', `${plural(totalMoves, 'move')} played`, '', 'Finished'); updateButtons(); } });
    view.enqueue(jobs);
  }
  function pause() { view.stop(); playing = false; updateButtons(); setStatus('Paused', 'press Play to continue', '', 'Paused'); }
  function stepOnce() {
    if (playing) { pause(); return; }
    if (view.busy() || !steps.length) return;
    if (cursor >= steps.length) { cursor = 0; view.setState(Cube.solved()); }
    const idx = cursor, job = jobFor(steps[idx], idx), after = job.done;
    job.done = () => { after(); if (cursor >= steps.length) setStatus('Finished', `${plural(totalMoves, 'move')} played`, '', 'Finished'); updateButtons(); };
    view.enqueue([job]);
  }
  function playMoves(fromState, moves, label, line, onDone, plainLabel) {
    view.stop();
    playing = true;
    cursor = steps.length;
    updateButtons();
    view.setState(fromState);
    const jobs = moves.map((m, i) => ({ type: 'move', move: m,
      before: () => { if (line) showLine(line); setStatus(label, `move ${i + 1} of ${moves.length}<b>${esc(Cube.moveName(m))}</b>`, '', `${plainLabel || 'Turn'} ${i + 1} of ${moves.length}: ${friendly(m).text}`); },
      done: updateBadge }));
    jobs.push({ type: 'wait', ms: 0, done: () => { playing = false; cursor = steps.length; showLine(0); setStatus(label, 'finished', '', 'Finished'); updateButtons(); if (onDone) onDone(); } });
    view.enqueue(jobs);
  }
  function stateBeforeApply(index) {
    let s = Cube.solved(), seen = 0;
    for (const ev of result.timeline) {
      if (ev.type === 'reset') s = Cube.solved();
      else if (ev.type === 'apply') { if (seen === index) return s; s = Cube.applyAll(s, ev.opt); seen++; }
    }
    return s;
  }

  // ------------------------------------------------------------ tabs
  const tabs = [...document.querySelectorAll('#tabs [role="tab"]')];
  function selectTab(tab) {
    tabs.forEach(t => { const on = t === tab; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; $(t.getAttribute('aria-controls')).hidden = !on; });
    $('views').scrollTop = 0;
  }
  tabs.forEach((t, i) => {
    t.tabIndex = i === 0 ? 0 : -1;
    t.addEventListener('click', () => selectTab(t));
    t.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      selectTab(next); next.focus();
    });
  });

  // ------------------------------------------------------------ guided tour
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
  let TOUR = TOUR_CODE;
  let tourAt = -1;
  function placeTour() {
    const s = TOUR[tourAt], el = document.querySelector(s.target);
    if (!el) return;
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect(), pad = 6;
    const spot = $('tourSpot'), card = $('tourCard');
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const cw = card.offsetWidth, ch = card.offsetHeight, vw = innerWidth, vh = innerHeight, gap = 16;
    let left, top;
    if (r.right + gap + cw < vw) { left = r.right + gap; top = r.top; }
    else if (r.left - gap - cw > 0) { left = r.left - gap - cw; top = r.top; }
    else if (r.bottom + gap + ch < vh) { left = r.left; top = r.bottom + gap; }
    else { left = r.left + 16; top = Math.max(16, r.top + 16); }
    card.style.left = `${Math.max(16, Math.min(left, vw - cw - 16))}px`;
    card.style.top = `${Math.max(16, Math.min(top, vh - ch - 16))}px`;
  }
  function showTourStep(i) {
    tourAt = i;
    const s = TOUR[i];
    if (s.tab) selectTab($(s.tab));
    $('tourCount').textContent = `Step ${i + 1} of ${TOUR.length}`;
    $('tourTitle').textContent = s.title;
    $('tourText').textContent = s.text;
    $('tourBack').disabled = i === 0;
    $('tourNext').textContent = i === TOUR.length - 1 ? 'Finish' : 'Next';
    $('tour').hidden = false;
    placeTour();
    $('tourNext').focus();
  }
  function endTour() { $('tour').hidden = true; tourAt = -1; if (mode === 'code') selectTab($('tab-trace')); }
  const startTour = () => { TOUR = mode === 'simple' ? TOUR_SIMPLE : TOUR_CODE; showTourStep(0); };
  $('btnTour').addEventListener('click', startTour);
  $('introTour').addEventListener('click', startTour);
  $('sTour').addEventListener('click', startTour);
  $('tourNext').addEventListener('click', () => (tourAt >= TOUR.length - 1 ? endTour() : showTourStep(tourAt + 1)));
  $('tourBack').addEventListener('click', () => tourAt > 0 && showTourStep(tourAt - 1));
  $('tourSkip').addEventListener('click', endTour);
  addEventListener('resize', () => { if (tourAt >= 0) placeTour(); });
  document.addEventListener('keydown', e => {
    if (tourAt < 0) return;
    if (e.key === 'Escape') endTour();
    else if (e.key === 'ArrowRight') $('tourNext').click();
    else if (e.key === 'ArrowLeft') $('tourBack').click();
  });

  // ------------------------------------------------------------ events
  src.addEventListener('input', () => { pinnedTrace = 0; scheduleCompile(); });
  src.addEventListener('scroll', syncScroll);
  ['keyup', 'click', 'select'].forEach(ev => src.addEventListener(ev, () => { updateCursor(); pinnedTrace = 0; scheduleTrace(); }));
  src.addEventListener('keydown', e => {
    if (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      src.setRangeText('  ', src.selectionStart, src.selectionEnd, 'end');
      scheduleCompile();
    }
  });

  document.addEventListener('click', e => {
    const stage = e.target.closest('button.stage');
    if (stage) { selectTab($(stage.dataset.tab)); return; }
    const t = e.target.closest('[data-line], [data-play-apply], [data-show-alg], [data-trace]');
    if (!t || t.disabled) return;
    if (t.dataset.trace !== undefined) { pinnedTrace = parseInt(t.dataset.trace, 10); renderTrace(); return; }
    if (t.dataset.playApply !== undefined) {
      const i = parseInt(t.dataset.playApply, 10), ap = result.applies[i];
      playMoves(stateBeforeApply(i), $('asWritten').checked ? ap.raw : ap.opt, `Playing line ${ap.line} only`, ap.line);
    } else if (t.dataset.showAlg !== undefined) showAlg(parseInt(t.dataset.showAlg, 10));
    else jumpTo(parseInt(t.dataset.line, 10));
  });

  $('btnPlay').addEventListener('click', () => (playing ? pause() : play()));
  $('btnStep').addEventListener('click', stepOnce);
  $('btnEnd').addEventListener('click', showFinal);
  $('btnView').addEventListener('click', () => view.resetView());
  $('btnNotation').addEventListener('click', () => selectTab($('tab-help')));
  $('showLabels').addEventListener('change', e => view.setLabels(mode === 'code' && e.target.checked));
  const speed = $('speed');
  const applySpeed = () => view.setSpeed(680 - parseInt(speed.value, 10));
  speed.addEventListener('input', () => { $('sSpeed').value = speed.value; applySpeed(); });
  $('sSpeed').addEventListener('input', () => { speed.value = $('sSpeed').value; applySpeed(); });
  $('asWritten').addEventListener('change', () => { buildSteps(); showFinal(); });

  const hideIntro = () => { $('intro').hidden = true; try { localStorage.setItem('kubus-intro-hidden', '1'); } catch (err) { /* storage unavailable */ } };
  $('introClose').addEventListener('click', hideIntro);
  try { if (localStorage.getItem('kubus-intro-hidden') === '1') $('intro').hidden = true; } catch (err) { /* storage unavailable */ }

  let algTimer = null;
  $('algset').addEventListener('input', () => { clearTimeout(algTimer); algTimer = setTimeout(renderAlgCheck, 250); });
  $('btnSpeed').addEventListener('click', () => {
    const btn = $('btnSpeed');
    btn.disabled = true; btn.textContent = 'Running...';
    setTimeout(() => {
      const rows = K.speedTest([1000, 5000, 10000]);
      $('speedOut').innerHTML = `<div class="table-wrap"><table><thead><tr><th class="num">Scrambles</th><th class="num">Tokens</th><th class="num">Moves</th><th class="num">Time (ms)</th><th class="num">Scrambles per second</th></tr></thead><tbody>${
        rows.map(r => `<tr><td class="num mono">${r.scrambles.toLocaleString()}</td><td class="num mono">${r.tokens.toLocaleString()}</td><td class="num mono">${r.moves.toLocaleString()}</td><td class="num mono">${r.ms.toFixed(0)}</td><td class="num mono">${r.perSecond.toLocaleString()}</td></tr>`).join('')
      }</tbody></table></div><p class="sub" style="margin-top:8px">Going from 5,000 to 10,000 scrambles roughly doubles the time, which is what a linear, O(n) compiler should do. The first run is slower while the browser warms up.</p>`;
      btn.disabled = false; btn.textContent = 'Run again';
    }, 30);
  });

  const exampleSel = $('example');
  exampleSel.innerHTML = '<option value="mine">Your current program</option>' + EXAMPLES.map(x => `<option value="${x.id}">${esc(x.label)}</option>`).join('');
  exampleSel.addEventListener('change', () => {
    if (exampleSel.value === 'mine') return;
    src.value = EXAMPLES.find(x => x.id === exampleSel.value).source;
    src.setSelectionRange(0, 0);
    src.scrollTop = 0;
    pinnedTrace = 0;
    compileNow();
    updateCursor();
  });

  // ------------------------------------------------------------ simple view
  // The simple view never shows code. Every button press edits the same
  // Kubus program the code view shows, and the same compiler runs it.
  let mode = 'simple';
  let lastSolve = null;   // the last method solve: { start, base, text, compare, method }
  const PAD = [['U', 'Top', 'white'], ['F', 'Front', 'green'], ['R', 'Right', 'red'],
               ['D', 'Bottom', 'yellow'], ['B', 'Back', 'blue'], ['L', 'Left', 'orange']];
  $('pad').innerHTML = PAD.map(([f, name, colour]) => `<div class="face-tile" style="--face:${Cube.COLOR[f]}">
      <span class="name"><b class="face-letter">${f}</b>${name}<small>${colour} middle</small></span>
      <div class="turns">${[f, f + "'", f + '2'].map(t => `<button type="button" data-turn="${t}">${t}</button>`).join('')}</div></div>`).join('');
  const MORE = [['M', 'Middle slice', 'between left and right, turns like L'], ['E', 'Equator slice', 'between top and bottom, turns like D'],
                ['S', 'Standing slice', 'between front and back, turns like F'], ['x', 'Whole cube', 'turns like R'],
                ['y', 'Whole cube', 'turns like U'], ['z', 'Whole cube', 'turns like F']];
  $('moreTurns').innerHTML = MORE.map(([f, name, sub]) => `<div class="more-row"><span>${name}<small>${sub}</small></span>
      <div class="turns">${[f, f + "'", f + '2'].map(t => `<button type="button" data-turn="${t}">${t}</button>`).join('')}</div></div>`).join('');

  // ------------------------------------------------------------ keyboard
  // Letters: the letter of the turn, Shift for the other way, 2 for a half turn.
  // csTimer style: the layout of csTimer's virtual cube (right hand I/K = R).
  const CSTIMER = {
    KeyI: 'R', KeyK: "R'", KeyJ: 'U', KeyF: "U'", KeyH: 'F', KeyG: "F'", KeyD: 'L', KeyE: "L'", KeyS: 'D', KeyL: "D'",
    KeyW: 'B', KeyO: "B'", Semicolon: 'y', KeyA: "y'", KeyT: 'x', KeyY: 'x', KeyB: "x'", KeyN: "x'", KeyP: 'z', KeyQ: "z'",
    KeyU: 'r', KeyM: "r'", KeyV: 'l', KeyR: "l'", Digit5: 'M', Digit6: 'M', KeyX: "M'", Period: "M'",
    KeyC: 'u', Comma: "u'", KeyZ: 'd', Slash: "d'"
  };
  const KEY_LABEL = code => ({ Semicolon: ';', Period: '.', Comma: ',', Slash: '/' }[code] || code.replace(/^Key|^Digit/, ''));
  let keyLayout = 'letters';
  try { if (localStorage.getItem('kubus-keys') === 'cstimer') keyLayout = 'cstimer'; } catch (err) { /* ignore */ }
  function keysFor(turn) {
    if (keyLayout === 'letters') {
      const base = turn.replace(/[2']/g, '');
      const key = base.toUpperCase();
      if (turn.endsWith('2')) return `${key} then 2`;
      return turn.endsWith("'") ? `Shift+${key}` : key;
    }
    const codes = Object.keys(CSTIMER).filter(c => CSTIMER[c] === turn).map(KEY_LABEL);
    return codes.join(' or ');
  }
  function renderKeys() {
    [...$('keys').querySelectorAll('[data-layout]')].forEach(b => b.setAttribute('aria-checked', String(b.dataset.layout === keyLayout)));
    $('keysText').innerHTML = keyLayout === 'letters'
      ? 'Press <kbd>U</kbd> <kbd>R</kbd> <kbd>F</kbd> <kbd>D</kbd> <kbd>L</kbd> <kbd>B</kbd> to turn a side clockwise. Hold <kbd>Shift</kbd> for the other way. Press <kbd>2</kbd> to make your last turn a half turn. <kbd>M</kbd> <kbd>E</kbd> <kbd>S</kbd> turn the middle slices and <kbd>X</kbd> <kbd>Y</kbd> <kbd>Z</kbd> the whole cube. <kbd>Backspace</kbd> undoes.'
      : 'Keys sit where your fingers would turn a real cube, like the virtual cube in csTimer. <kbd>2</kbd> doubles your last turn, <kbd>Backspace</kbd> undoes.';
    const groups = {};
    Object.entries(CSTIMER).forEach(([code, t]) => { (groups[t] = groups[t] || []).push(KEY_LABEL(code)); });
    $('keymap').innerHTML = Object.entries(groups).map(([t, keys]) => `<span>${keys.map(k => `<kbd>${esc(k)}</kbd>`).join('')}<b class="mono">${esc(t)}</b></span>`).join('');
    $('keymap').hidden = keyLayout !== 'cstimer';
    document.querySelectorAll('[data-turn]').forEach(b => {
      const k = keysFor(b.dataset.turn);
      b.title = `${turnWords(Cube.parseMove(b.dataset.turn))}${k ? ` · key: ${k}` : ''}`;
    });
  }
  function pressFlash(turn) {
    document.querySelectorAll(`[data-turn="${CSS.escape(turn)}"]`).forEach(b => { b.classList.add('pressed'); setTimeout(() => b.classList.remove('pressed'), 180); });
  }
  // "2" turns the last quarter turn into a half turn (R becomes R2).
  function doubleLast() {
    const lines = trimmedLines();
    const i = lines.length - 1;
    const line = i >= 0 ? lines[i].trim() : '';
    if (!/^apply\b/.test(line) || line.includes('//')) { toast('Turn a side first, then press 2 to make it a half turn.', true); return; }
    const parts = line.split(/\s+/), last = parts[parts.length - 1];
    if (!/^([URFDLBMESxyz]|[udlrfb])'?$/.test(last)) { toast('Press 2 straight after a quarter turn to make it a half turn.', true); return; }
    const prev = result.finalState, base = last.replace("'", '');
    parts[parts.length - 1] = base + '2';
    lines[i] = parts.join(' ');
    setSource(lines.join('\n') + '\n');
    view.setState(prev);
    view.enqueue([{ type: 'move', move: Cube.parseMove(last), done: updateBadge }]);
    pressFlash(base + '2');
  }
  function onKey(e) {
    if (mode !== 'simple' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (!$('tour').hidden) return;
    if (e.key === 'Backspace') { e.preventDefault(); undoLast(); return; }
    if (e.code === 'Digit2' && !e.shiftKey) { e.preventDefault(); doubleLast(); return; }
    let turn = null;
    if (keyLayout === 'letters') {
      const letter = /^Key([A-Z])$/.exec(e.code);
      if (letter && 'URFDLBMES'.includes(letter[1])) turn = letter[1];
      else if (letter && 'XYZ'.includes(letter[1])) turn = letter[1].toLowerCase();
      if (turn && e.shiftKey) turn += "'";
    } else if (!e.shiftKey) turn = CSTIMER[e.code] || null;
    if (!turn) return;
    e.preventDefault();
    appendMove(turn);
    pressFlash(turn);
  }
  document.addEventListener('keydown', onKey);
  $('keys').addEventListener('click', e => {
    const b = e.target.closest('[data-layout]');
    if (!b) return;
    keyLayout = b.dataset.layout;
    try { localStorage.setItem('kubus-keys', keyLayout); } catch (err) { /* ignore */ }
    renderKeys();
  });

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
  $('recipes').innerHTML = RECIPES.map((r, i) => `<button type="button" class="recipe" data-recipe="${i}"><strong>${esc(r.title)}</strong><span>${esc(r.text)}</span></button>`).join('');

  let toastTimer = null;
  function toast(msg, warn) {
    const el = $('sToast');
    el.textContent = msg;
    el.classList.toggle('warn', !!warn);
    clearTimeout(toastTimer);
    if (msg) toastTimer = setTimeout(() => { el.textContent = ''; }, 6000);
  }

  function countStructure() {
    const c = { repeats: 0, backwards: 0, names: new Set(), shortcuts: 0 };
    (function walk(n) {
      if (!n) return;
      if (n.type === 'Repeat') c.repeats++;
      if (n.type === 'Inverse') c.backwards++;
      if (n.type === 'Ref') c.names.add(n.name);
      if (n.type === 'Comm' || n.type === 'Conj') c.shortcuts++;
      (n.items || []).forEach(walk);
      ['body', 'a', 'b', 'alg'].forEach(k => n[k] && walk(n[k]));
    })({ items: result.ast.stmts });
    return c;
  }

  function renderSimple() {
    if (!lastSolve || src.value !== lastSolve.text) { $('sResultCard').hidden = true; $('compare').hidden = true; }
    const moves = result.applies.flatMap(a => a.raw);
    $('sCount').textContent = moves.length;
    $('sMoves').innerHTML = moves.length
      ? moves.slice(0, 120).map(fchip).join('') + (moves.length > 120 ? `<span class="fchip">+${moves.length - 120} more</span>` : '')
      : '<span class="none">No turns yet. Tap a button above to turn a side, or try something below.</span>';

    const c = result.counts, d = result.diagnostics;
    const first = stage => d.find(x => x.stage === stage && x.severity === 'error');
    const items = [];
    if (!result.tokens.length) {
      items.push(['', 'Read', 'lexer', 'Nothing to read yet.']);
      items.push(['', 'Understand', 'parser', 'Waiting for your first turn.']);
      items.push(['', 'Check', 'checker', 'Nothing to check yet.']);
      items.push(['', 'Tidy up', 'optimizer', 'Nothing to tidy yet.']);
    } else {
      const lx = first('lexer');
      items.push(lx ? ['bad', 'Read', 'lexer', `Found something it doesn't recognise. ${lx.message}`]
        : ['ok', 'Read', 'lexer', `Split the program into ${plural(result.tokens.length, 'word')}: one for each turn, plus a few instructions.`]);
      const px = first('parser');
      if (px) items.push(['bad', 'Understand', 'parser', `Couldn't make sense of part of it. ${px.message}`]);
      else {
        const s = countStructure(), parts = [];
        if (s.repeats) parts.push(plural(s.repeats, 'repeat'));
        if (s.backwards) parts.push(`${s.backwards} "do it backwards"`);
        if (s.names.size) parts.push(plural(s.names.size, 'named recipe'));
        if (s.shortcuts) parts.push(plural(s.shortcuts, 'shortcut'));
        const listed = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
        items.push(['ok', 'Understand', 'parser', parts.length ? `Found ${listed}, and worked out what each one means.` : 'A plain list of turns, done in order.']);
      }
      const cx = first('checker');
      const tips = d.filter(x => x.severity === 'warning');
      const passes = d.filter(x => x.severity === 'pass').length;
      const passText = passes ? ` It also checked the cube ${passes === 1 ? 'once' : passes + ' times'}, and every check passed.` : '';
      if (cx) items.push(['bad', 'Check', 'checker', cx.message]);
      else if (tips.length) {
        const combine = tips.filter(t => /can be written|cancel out/.test(t.message)).length;
        items.push(['tip', 'Check', 'checker', (combine ? `No mistakes, but some turns in a row could be combined into one. Tidy up will do it.` : `No mistakes, but it found ${plural(tips.length, 'thing')} worth a look.`) + passText]);
      } else items.push(['ok', 'Check', 'checker', 'No mistakes found.' + passText]);
      const saved = c.rawMoves - c.optMoves;
      items.push(saved > 0
        ? ['ok', 'Tidy up', 'optimizer', `Removed ${plural(saved, 'wasted turn')}, like a turn followed by its opposite. The cube only does ${plural(c.optMoves, 'turn')} instead of ${c.rawMoves}.`]
        : ['ok', 'Tidy up', 'optimizer', c.rawMoves ? 'Nothing wasted: every turn is needed.' : 'No turns to tidy.']);
    }
    $('sSteps').innerHTML = items.map(([cls, title, tech, text], i) =>
      `<li class="${cls}"><span class="n">${i + 1}</span><div><strong>${title}<small>${tech}</small></strong><span>${esc(text)}</span></div></li>`).join('');
  }

  function setSource(text) {
    src.value = text;
    pinnedTrace = 0;
    $('example').value = 'mine';
    compileNow();
  }
  const trimmedLines = () => { const t = src.value.replace(/\s+$/, ''); return t ? t.split('\n') : []; };

  function appendMove(name) {
    const prev = result.finalState;
    const lines = trimmedLines();
    const last = lines.length ? lines[lines.length - 1].trim() : '';
    if (/^apply\b/.test(last) && !last.includes('//')) lines[lines.length - 1] = lines[lines.length - 1].replace(/\s+$/, '') + ' ' + name;
    else lines.push('apply ' + name);
    setSource(lines.join('\n') + '\n');
    toast('');
    view.setState(prev);
    view.enqueue([{ type: 'move', move: Cube.parseMove(name), done: updateBadge }]);
  }

  function undoLast() {
    const prev = result.finalState, lines = trimmedLines();
    let i = lines.length - 1;
    while (i >= 0 && (!lines[i].trim() || lines[i].trim().startsWith('//'))) i--;
    if (i < 0) { toast('Nothing to undo.', true); return; }
    const line = lines[i].trim();
    let undone = null;
    if (/^apply\b/.test(line) && !line.includes('//')) {
      const parts = line.split(/\s+/);
      const mv = parts.length > 1 ? Cube.parseMove(parts[parts.length - 1]) : null;
      if (mv && parts.length > 2) { parts.pop(); lines[i] = parts.join(' '); undone = mv; }
      else { lines.splice(i, 1); undone = mv; }
    } else lines.splice(i, 1);
    setSource(lines.length ? lines.join('\n') + '\n' : '');
    if (undone && undone.q) {
      view.setState(prev);
      view.enqueue([{ type: 'move', move: Cube.invert(undone), done: updateBadge }]);
      toast(`Undid ${turnWords(undone)}.`);
    } else toast('Removed the last step.');
  }

  function tidy() {
    const before = result.counts.rawMoves, after = result.counts.optMoves;
    if (!before) { toast('Nothing to tidy yet.', true); return; }
    if (result.counts.errors) { toast('Fix the problem shown in "What the compiler did" first.', true); return; }
    if (before === after && !result.lets.size) { toast('Nothing to tidy: every turn is needed.'); return; }
    const out = [];
    for (const ev of result.timeline) {
      if (ev.type === 'apply' && ev.opt.length) out.push('apply ' + K.toText(ev.opt));
      else if (ev.type === 'reset') out.push('reset');
      else if (ev.type === 'expect') out.push('expect ' + ev.state);
    }
    setSource(out.length ? out.join('\n') + '\n' : '');
    toast(before === after ? 'Tidied: every turn is now listed one by one.' : `Tidied: removed ${plural(before - after, 'wasted turn')} (${before} → ${after}). The cube looks exactly the same.`);
  }

  function rewind() {
    if (result.counts.errors) { toast('Fix the problem shown in "What the compiler did" first.', true); return; }
    if (Cube.CHECKS.solved.test(result.finalState) === 0) { toast('The cube is already solved.'); return; }
    let seg = [];
    for (const ev of result.timeline) { if (ev.type === 'reset') seg = []; else if (ev.type === 'apply') seg = seg.concat(ev.opt); }
    const back = seg.slice().reverse().map(Cube.invert);
    toast(`Playing ${plural(back.length, 'turn')} backwards...`);
    playMoves(result.finalState, back, 'Solving by rewinding', 0, () => { setSource(''); toast(`Solved by playing ${plural(back.length, 'turn')} backwards.`); }, 'Rewinding: turn');
  }

  // ------------------------------------------------------------ solving methods
  // Every method solves the same cube; the chosen one is played and written
  // into the program as named steps, each followed by an expect check.
  const Methods = window.Methods;
  const TPS = 6;   // turns per second of a fast cuber, for the time estimate
  let method = 'cfop';
  try { const m = localStorage.getItem('kubus-method'); if (Methods.INFO[m]) method = m; } catch (err) { /* ignore */ }
  const stm = moves => Methods.count(moves).stm;

  function renderMethodPick() {
    $('methodPick').innerHTML = Methods.ORDER.map(m => `<button type="button" role="radio" data-method="${m}" aria-checked="${m === method}">${Methods.INFO[m].name}</button>`).join('');
    const info = Methods.INFO[method];
    $('methodAbout').innerHTML = `${esc(info.short)} <span class="by">Named after ${esc(info.by)}.</span>`;
    $('sSolve').textContent = `Solve with ${info.name}`;
  }

  function methodParts(m, sol, only) {
    const info = Methods.INFO[m], parts = [];
    sol.stages.forEach((st, i) => {
      if (only && st.key !== only) return;
      const si = info.stages[i], label = `Step ${i + 1} of ${sol.stages.length}, ${si.name}`;
      if (st.parts && st.parts.length) {
        st.parts.forEach(p => parts.push({ stage: st.key, moves: p.moves, label: `${label}, ${p.label}`, done: `${si.name}: ${p.label} in its slot (${p.note})` }));
      } else if (st.moves.length) parts.push({ stage: st.key, moves: st.moves, label, done: `${si.name} done` });
    });
    return parts;
  }

  function programFor(m, sol, base) {
    const info = Methods.INFO[m];
    const taken = new Set(K.compile(base.join('\n') + '\n').lets.keys());
    const name = stem => { let n = stem, k = 2; while (taken.has(n)) n = `${stem}_${k++}`; taken.add(n); return n; };
    const lets = ['', `// Solved with ${info.name}: ${info.stages.map(st => st.name).join(', ')}`], applies = [];
    sol.stages.forEach((st, i) => {
      const si = info.stages[i];
      if (st.parts && st.parts.length) {
        const names = st.parts.map((p, j) => { const n = name(`${si.let}_${j + 1}`); lets.push(`let ${n} = ${K.toText(p.moves)}   // ${p.note}`); return n; });
        applies.push(`apply ${names.join(' ')}`);
      } else if (st.moves.length) { const n = name(si.let); lets.push(`let ${n} = ${K.toText(st.moves)}`); applies.push(`apply ${n}`); }
      applies.push(`expect ${si.check}`);
    });
    return lets.concat(applies);
  }

  function highlightStage(stage) {
    [...$('resultSteps').children].forEach(li => li.classList.toggle('active', li.dataset.stage === stage));
  }

  function playStages(from, parts, title, onDone) {
    view.stop();
    playing = true;
    cursor = steps.length;
    updateButtons();
    view.setState(from);
    const jobs = [];
    parts.forEach(p => {
      p.moves.forEach((m, i) => jobs.push({ type: 'move', move: m,
        before: () => { highlightStage(p.stage); setStatus(`${title}: ${p.label}`, `move ${i + 1} of ${p.moves.length}<b>${esc(Cube.moveName(m))}</b>`, '', `${p.label}: turn ${i + 1} of ${p.moves.length}, ${turnWords(m)}`); },
        done: updateBadge }));
      jobs.push({ type: 'wait', ms: 700, before: () => setStatus(p.done, '', 'pass', p.done) });
    });
    jobs.push({ type: 'wait', ms: 0, done: () => { playing = false; updateButtons(); highlightStage(null); setStatus(`Solved with ${title}`, '', 'pass', `Solved with ${title}`); if (onDone) onDone(); } });
    view.enqueue(jobs);
  }

  function renderResult(m, sol) {
    const info = Methods.INFO[m];
    $('resultTitle').textContent = `How ${info.name} solved it`;
    $('resultSub').textContent = info.short;
    $('resultSteps').innerHTML = sol.stages.map((st, i) => {
      const si = info.stages[i], n = stm(st.moves);
      const count = st.parts && st.parts.length
        ? `${plural(n, 'turn')}: ${st.parts.map(p => stm(p.moves)).join(' + ')}`
        : n ? plural(n, 'turn') : 'already done';
      return `<li data-stage="${st.key}"><span class="n">${i + 1}</span><div><strong>${esc(si.name)}</strong><span>${esc(si.plain)}</span><em>${count} · checked with <code>expect ${si.check}</code></em></div>
        ${st.moves.length ? `<button type="button" class="link-btn" data-replay="${st.key}">Replay</button>` : '<span></span>'}</li>`;
    }).join('');
    $('resultFoot').textContent = `${plural(sol.stm, 'turn')} in total. The solution was added to your program as named steps, each followed by a check that the compiler verified.`;
    $('sResultCard').hidden = false;
  }

  function renderCompare(cmp, current) {
    const ok = cmp.results.filter(r => r.ok).sort((a, b) => a.stm - b.stm || a.htm - b.htm);
    if (!ok.length) { $('compare').hidden = true; return; }
    const max = Math.max(...ok.map(r => r.stm)), best = ok[0], worst = ok[ok.length - 1];
    $('compareTitle').textContent = `Shortest for this cube: ${Methods.INFO[best.method].name}, ${best.stm} turns`;
    $('compareList').innerHTML = ok.map(r => {
      const info = Methods.INFO[r.method];
      return `<li class="${r.method === current ? 'current' : ''}${r.method === best.method ? ' best' : ''}">
        <div class="c-name"><strong>${info.name}</strong>${r.method === best.method ? '<span class="badge">Fewest turns</span>' : ''}${r.method === current ? '<span class="badge plain">Playing</span>' : ''}</div>
        <div class="c-bar" aria-hidden="true"><i style="width:${(100 * r.stm / max).toFixed(1)}%"></i></div>
        <div class="c-num"><b>${r.stm}</b> turns<small>about ${(r.stm / TPS).toFixed(1)} s</small></div>
        <button type="button" class="link-btn" data-play-method="${r.method}">${r.method === current ? 'Replay' : 'Watch'}</button></li>`;
    }).join('');
    const total = cmp.results.reduce((n, r) => n + (r.ms || 0), 0);
    const slices = ok.filter(r => r.htm !== r.stm).map(r => `${Methods.INFO[r.method].name} would be ${r.htm}`);
    const gap = worst.stm - best.stm;
    $('compareFoot').textContent = (gap ? `${Methods.INFO[best.method].name} needs ${gap} fewer ${gap === 1 ? 'turn' : 'turns'} than ${Methods.INFO[worst.method].name} here. ` : 'All four need the same number of turns here. ')
      + `Times assume a fast cuber doing ${TPS} turns a second. A middle-slice turn counts as one turn`
      + (slices.length ? ` (counted as two, ${slices.join(' and ')}).` : '.')
      + ` All four were worked out in ${Math.max(1, Math.round(total))} ms.`;
    $('compare').hidden = false;
  }

  let ready = false;
  function whenReady(fn) {
    if (ready) { fn(); return; }
    toast('Getting the solvers ready (only the first time)...');
    setTimeout(() => { Methods.warmUp(); ready = true; fn(); }, 40);
  }

  function solveWith(m) {
    if (result.counts.errors) { toast('Fix the problem shown in "What the compiler did" first.', true); return; }
    method = m;
    try { localStorage.setItem('kubus-method', m); } catch (err) { /* ignore */ }
    renderMethodPick();
    let start, base, cmp = null;
    if (lastSolve && src.value === lastSolve.text) { start = lastSolve.start; base = lastSolve.base; cmp = lastSolve.compare; }
    else {
      if (Cube.CHECKS.solved.test(result.finalState) === 0) { toast('The cube is already solved. Mix it up first.'); return; }
      start = result.finalState; base = trimmedLines();
    }
    whenReady(() => {
      if (!cmp) cmp = Methods.compare(start);
      const sol = cmp.results.find(r => r.method === m);
      const info = Methods.INFO[m];
      if (!sol || !sol.ok) { toast(`Sorry, ${info.name} could not finish this one.`, true); return; }
      setSource(base.concat(programFor(m, sol, base)).join('\n') + '\n');
      lastSolve = { start, base, text: src.value, compare: cmp, method: m };
      renderResult(m, sol);
      renderCompare(cmp, m);
      toast(`Solving with ${info.name}: ${plural(sol.stm, 'turn')} in ${sol.stages.length} steps.`);
      playStages(start, methodParts(m, sol), info.name);
    });
  }

  function replayStage(key) {
    if (!lastSolve) return;
    const sol = lastSolve.compare.results.find(r => r.method === lastSolve.method);
    let s = lastSolve.start;
    for (const st of sol.stages) { if (st.key === key) break; s = Cube.applyAll(s, st.moves); }
    playStages(s, methodParts(lastSolve.method, sol, key), Methods.INFO[lastSolve.method].name);
  }

  function setMode(m, fromHash) {
    mode = m;
    document.body.classList.toggle('mode-simple', m === 'simple');
    document.body.classList.toggle('mode-code', m === 'code');
    $('btnMode').textContent = m === 'simple' ? 'Show the code' : 'Back to simple view';
    const canvas = $('cubeCanvas'), host = m === 'code' ? $('cubePanel') : $('simpleCubeHost');
    host.insertBefore(canvas, host.firstChild);
    view.setLabels(m === 'code' ? $('showLabels').checked : false);
    if (!fromHash) { try { location.hash = m; } catch (err) { /* ignore */ } }
    showFinal();
    syncScroll();
  }
  addEventListener('hashchange', () => {
    const h = location.hash.slice(1);
    if ((h === 'code' || h === 'simple') && h !== mode) setMode(h, true);
  });

  $('btnMode').addEventListener('click', () => setMode(mode === 'simple' ? 'code' : 'simple'));
  $('sSeeCode').addEventListener('click', () => { setMode('code'); selectTab($('tab-trace')); });
  $('sPlay').addEventListener('click', () => (playing ? pause() : play()));
  $('sSkip').addEventListener('click', showFinal);
  $('sView').addEventListener('click', () => view.resetView());
  $('sUndo').addEventListener('click', undoLast);
  $('sTidy').addEventListener('click', tidy);
  $('sBack').addEventListener('click', rewind);
  $('sSolve').addEventListener('click', () => solveWith(method));
  $('methodPick').addEventListener('click', e => {
    const b = e.target.closest('[data-method]');
    if (!b) return;
    method = b.dataset.method;
    try { localStorage.setItem('kubus-method', method); } catch (err) { /* ignore */ }
    renderMethodPick();
  });
  $('compareList').addEventListener('click', e => { const b = e.target.closest('[data-play-method]'); if (b) solveWith(b.dataset.playMethod); });
  $('resultCode').addEventListener('click', () => { setMode('code'); selectTab($('tab-msg')); });
  $('resultSteps').addEventListener('click', e => { const b = e.target.closest('[data-replay]'); if (b) replayStage(b.dataset.replay); });
  // Build the solvers' tables in small pieces while the page is idle.
  (function warm(i) {
    const steps = Methods.warmSteps;
    if (i >= steps.length) { ready = true; return; }
    setTimeout(() => { try { steps[i](); } catch (err) { /* built on first use instead */ } warm(i + 1); }, i ? 250 : 1200);
  })(0);
  $('sClear').addEventListener('click', () => { setSource(''); toast('Started over with a solved cube.'); });
  $('pad').addEventListener('click', e => { const b = e.target.closest('[data-turn]'); if (b) appendMove(b.dataset.turn); });
  $('recipes').addEventListener('click', e => {
    const b = e.target.closest('[data-recipe]');
    if (!b) return;
    const r = RECIPES[parseInt(b.dataset.recipe, 10)];
    setSource(r.source());
    toast(`Playing "${r.title}".`);
    play();
  });
  const hideWelcome = () => { $('sWelcome').hidden = true; try { localStorage.setItem('kubus-welcome-hidden', '1'); } catch (err) { /* ignore */ } };
  $('sWelcomeClose').addEventListener('click', hideWelcome);
  try { if (localStorage.getItem('kubus-welcome-hidden') === '1') $('sWelcome').hidden = true; } catch (err) { /* ignore */ }

  // ------------------------------------------------------------ start
  src.value = '// This is the program behind the simple view.\n// Tap buttons there, or type here, or pick an example above.\n';
  src.setSelectionRange(0, 0);
  $('algset').value = window.KUBUS_ALGSET;
  applySpeed();
  renderGrammar();
  renderAlgCheck();
  compileNow();
  updateCursor();
  renderMethodPick();
  renderKeys();
  setMode(location.hash.slice(1) === 'code' ? 'code' : 'simple', true);
})();
