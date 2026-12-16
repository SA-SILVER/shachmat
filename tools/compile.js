// Compiles Hebrew lesson sources (lessons/*.txt) into book.js, validating every move.
const fs = require('fs');
const path = require('path');
const { Game } = require('./chess-core.js');

const FIGS = Object.assign({}, JSON.parse(fs.readFileSync(path.join(__dirname, 'p1check.json'))));
const FIXES = fs.existsSync(path.join(__dirname, 'p1fix.json')) ? JSON.parse(fs.readFileSync(path.join(__dirname, 'p1fix.json'))) : {};
const GAMES = JSON.parse(fs.readFileSync(path.join(__dirname, 'games.json')));
const GAMEFIGS = JSON.parse(fs.readFileSync(path.join(__dirname, 'gamefigs.json')));
// Quiz answers that a Stockfish check rated as good as the book move ("FEN|uci" -> [uci,...])
const QUIZ_ALTS = fs.existsSync(path.join(__dirname, 'quiz-alts.json')) ? JSON.parse(fs.readFileSync(path.join(__dirname, 'quiz-alts.json'))) : {};
const errors = [];

function figFen(n, side) {
  let fen;
  if (FIXES[n] && FIXES[n].fen) fen = FIXES[n].fen;
  else if (FIGS[n]) fen = FIGS[n].fen;
  else if (GAMEFIGS[n]) return GAMEFIGS[n].fen;
  else throw new Error('no fig ' + n);
  return fen.split(' ')[0] + ' ' + (side || 'w') + ' KQkq - 0 1';
}

// ---------- PGN-ish move text tokenizer ----------
function lexMoves(s) {
  const toks = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '{') {
      let d = 1, j = i + 1;
      while (j < s.length && d) { if (s[j] === '{') d++; else if (s[j] === '}') d--; j++; }
      toks.push({ t: 'c', v: s.slice(i + 1, j - 1).trim() }); i = j; continue;
    }
    if (c === '(') { toks.push({ t: '(' }); i++; continue; }
    if (c === ')') { toks.push({ t: ')' }); i++; continue; }
    let j = i;
    while (j < s.length && !/[\s{}()]/.test(s[j])) j++;
    let w = s.slice(i, j); i = j;
    // strip move numbers "12." "12..." possibly glued "12.e4"
    const m = w.match(/^(\d+)\.(\.\.)?(.*)$/);
    if (m) { if (!m[3]) continue; w = m[3]; }
    if (/^\.\.\.?$/.test(w)) continue;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(w)) continue;
    let quiz = false;
    if (w[0] === '?' && w.length > 1) { quiz = true; w = w.slice(1); }
    const nag = (w.match(/[!?]+$/) || [''])[0];
    const san = w.slice(0, w.length - nag.length);
    toks.push({ t: 'm', san, nag, quiz });
  }
  return toks;
}

function moveNumberLabel(g) { return g.full + (g.turn === 'w' ? '.' : '...'); }

// parse move tokens starting at game g (mutated); returns list of nodes
function parseLine(toks, pos, g, ctx, isVar) {
  const nodes = [];
  let prevFen = g.fen();
  while (pos.i < toks.length) {
    const tk = toks[pos.i];
    if (tk.t === ')') { if (isVar) { pos.i++; return nodes; } errors.push(ctx + ': unexpected )'); pos.i++; continue; }
    if (tk.t === 'c') {
      pos.i++;
      if (nodes.length && !(nodes[nodes.length - 1].pre && nodes[nodes.length - 1].vars && false)) nodes[nodes.length - 1].comment = (nodes[nodes.length - 1].comment ? nodes[nodes.length - 1].comment + ' ' : '') + tk.v;
      else nodes.push({ pre: true, comment: tk.v });
      continue;
    }
    if (tk.t === '(') {
      pos.i++;
      const g2 = new Game(prevFen);
      const startFen = prevFen;
      const vnodes = parseLine(toks, pos, g2, ctx + ' (var)', true);
      const target = [...nodes].reverse().find((n) => n.san);
      const v = { startFen, nodes: vnodes };
      const lastN = nodes[nodes.length - 1];
      if (target) (target.vars = target.vars || []).push(v);
      else if (lastN && lastN.pre) (lastN.vars = lastN.vars || []).push(v);
      else nodes.push({ pre: true, vars: [v] });
      continue;
    }
    pos.i++;
    const label = moveNumberLabel(g);
    const before = g.fen();
    const r = g.move(tk.san.replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O'));
    if (!r) {
      errors.push(ctx + ': illegal move ' + label + tk.san + ' in ' + before + ' legal=' + g.moves().map((m) => g.san(m)).join(','));
      // skip rest of this line
      while (pos.i < toks.length && toks[pos.i].t !== ')') pos.i++;
      return nodes;
    }
    const clean = (x) => x.replace(/[+#]/g, '');
    if (clean(r.san) !== clean(tk.san)) errors.push(ctx + ': SAN mismatch ' + tk.san + ' -> ' + r.san);
    prevFen = before;
    nodes.push({ san: r.san + tk.nag, label, fenBefore: before, fen: g.fen(), uci: r.uci, quiz: tk.quiz });
  }
  return nodes;
}

function varToData(v) {
  return {
    start: v.startFen,
    moves: v.nodes.filter((n) => n.san).map((n) => ({ l: n.label, s: n.san, f: n.fen, u: n.uci, c: n.comment || '', v: (n.vars || []).map(varToData) })),
    pre: v.nodes.filter((n) => n.pre).map((n) => n.comment || '').join(' '),
  };
}

// ---------- lesson source parser ----------
function compileFile(file) {
  const src = fs.readFileSync(file, 'utf8').replace(/\r/g, '');
  const lessons = [];
  let L = null, g = null, block = null, pendingText = [], moveBuf = [];
  const ctxName = () => path.basename(file) + ' ' + (L ? L.id : '');

  const flushText = () => {
    if (!pendingText.length || !L) return;
    const text = pendingText.join('\n');
    pendingText = [];
    if (!g) { L.steps.push({ k: 'text', text, fen: null, block }); return; }
    L.steps.push({ k: 'text', text, fen: g.fen(), last: block && block.last, block, flip: block && block.flip });
  };
  const flushMoves = () => {
    if (!moveBuf.length) return;
    const s = moveBuf.join(' ');
    moveBuf = [];
    if (!g) { errors.push(ctxName() + ': moves without position'); return; }
    const toks = lexMoves(s);
    const nodes = parseLine(toks, { i: 0 }, g, ctxName(), false);
    for (const n of nodes) {
      if (n.pre) {
        const txt = n.comment || '';
        const st = { k: 'text', text: txt, fen: n.vars ? n.vars[0].startFen : g.fen(), last: block.last, block, flip: block.flip };
        if (n.vars) st.vars = n.vars.map(varToData);
        const prev = L.steps[L.steps.length - 1];
        if (prev && prev.k === 'text' && prev.block === block && prev.fen === st.fen) {
          if (txt) prev.text += '\n' + txt;
          if (st.vars) prev.vars = (prev.vars || []).concat(st.vars);
          continue;
        }
        L.steps.push(st);
        continue;
      }
      const st = {
        k: n.quiz ? 'quiz' : 'move', fen: n.fen, before: n.fenBefore, san: n.san, label: n.label, uci: n.uci,
        text: n.comment || '', block, flip: block.flip,
      };
      if (n.vars) st.vars = n.vars.map(varToData);
      L.steps.push(st);
      block.last = n.uci;
    }
  };

  const lines = src.split('\n');
  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li];
    const line = raw.trim();
    if (line.startsWith('//')) continue;
    let m;
    if ((m = line.match(/^===\s*(\S+)\s*\|\s*(.+)$/))) {
      flushMoves(); flushText();
      L = { id: m[1], title: m[2].trim(), chapter: null, steps: [] };
      lessons.push(L); g = null; block = null; continue;
    }
    if (!L) continue;
    if ((m = line.match(/^@chapter\s+(.+)$/))) { L.chapter = m[1].trim(); continue; }
    if ((m = line.match(/^@summary\s+(.+)$/))) { L.summary = m[1].trim(); continue; }
    if ((m = line.match(/^---\s*(.*)$/))) {
      flushMoves(); flushText();
      block = { title: m[1].trim(), last: null, flip: false };
      g = null;
      continue;
    }
    if ((m = line.match(/^@(fig|fen|game)\s+(.+)$/))) {
      flushMoves(); flushText();
      if (!block) block = { title: '', last: null, flip: false };
      try {
        if (m[1] === 'fig') {
          const [n, side] = m[2].trim().split(/\s+/);
          g = new Game(figFen(+n, side)); block.fig = +n;
        } else if (m[1] === 'game') {
          // @game <n> <ply>: position of book game n after <ply> half-moves
          const [n, ply] = m[2].trim().split(/\s+/).map(Number);
          const G = GAMES.find((x) => x.n === n);
          g = new Game();
          for (const mv of G.moves.slice(0, ply)) g.move(mv.san);
          g.history = []; g.positions = [g.posKey()];
        } else {
          let f = m[2].trim();
          if (f === 'start') f = undefined;
          else if (f.split(' ').length === 2) f += ' KQkq - 0 1';
          else if (f.split(' ').length === 1) f += ' w KQkq - 0 1';
          g = new Game(f);
        }
      } catch (e) { errors.push(ctxName() + ': bad position ' + m[2] + ' ' + e.message); g = null; }
      block.startFen = g && g.fen();
      block.last = null;
      continue;
    }
    if (line === '@flip') { if (block) block.flip = true; continue; }
    if ((m = line.match(/^@last\s+(\S+)$/))) { if (block) block.last = m[1]; continue; }
    if ((m = line.match(/^@practice\s+(\w+)(?:\s+([wb])(?=\s|$))?(?:\s+(.*))?$/))) {
      flushMoves(); flushText();
      if (!g || !block.startFen) { errors.push(ctxName() + ': practice without position'); continue; }
      // Practice always starts from the block's diagram position, not from where the moves above ended.
      const pf = block.startFen;
      L.steps.push({ k: 'practice', goal: m[1], side: m[2] || pf.split(' ')[1], text: (m[3] || '').trim(), fen: pf, block, flip: block.flip });
      continue;
    }
    if (/^(\d+\.|\.\.\.|\?|\(|\{)/.test(line) && g) {
      flushText();
      moveBuf.push(line);
      // a move paragraph continues until a blank line
      continue;
    }
    if (line === '') { flushMoves(); flushText(); continue; }
    if (moveBuf.length) { moveBuf.push(line); continue; }
    pendingText.push(line);
  }
  flushMoves(); flushText();
  return lessons;
}

function main() {
  const dir = path.join(__dirname, 'lessons');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).sort();
  let all = [];
  for (const f of files) all = all.concat(compileFile(path.join(dir, f)));
  // compact: blocks -> index
  const out = all.map((L) => {
    const blocks = [];
    const steps = L.steps.map((s) => {
      let bi = blocks.indexOf(s.block);
      if (s.block && bi < 0) { blocks.push(s.block); bi = blocks.length - 1; }
      const o = { k: s.k, t: s.text };
      if (s.fen) o.f = s.fen;
      if (s.before) o.b = s.before;
      if (s.san) { o.s = s.san; o.l = s.label; o.u = s.uci; }
      if (s.k === 'quiz' && QUIZ_ALTS[s.before + '|' + s.uci]) o.a = QUIZ_ALTS[s.before + '|' + s.uci];
      if (s.last && s.k === 'text') o.lm = s.last;
      if (s.goal) { o.g = s.goal; o.sd = s.side; }
      if (s.vars) o.v = s.vars;
      if (s.flip) o.fl = 1;
      if (bi >= 0) o.bk = bi;
      return o;
    });
    return { id: L.id, title: L.title, ch: L.chapter, sum: L.summary, blocks: blocks.map((b) => ({ title: b.title, fig: b.fig || null })), steps };
  });
  // carry chapter names forward
  let ch = null;
  for (const L of out) { if (L.ch) ch = L.ch; else L.ch = ch; }
  if (errors.length) { console.error(errors.join('\n')); console.error(errors.length + ' errors'); }
  const games = GAMES.map((G) => ({ n: G.n, moves: G.moves.map((m) => m.san) }));
  const js = '/* Generated from lesson sources. Content: "Chess Fundamentals" by J. R. Capablanca (1921, public domain), Hebrew translation and adaptation. */\nwindow.BOOK=' + JSON.stringify({ lessons: out }) + ';\n';
  const target = process.argv[2] || path.join(__dirname, 'book.js');
  fs.writeFileSync(target, js);
  console.log('lessons:', out.length, 'steps:', out.reduce((a, L) => a + L.steps.length, 0), 'bytes:', js.length, 'errors:', errors.length);
  process.exitCode = errors.length ? 1 : 0;
}
main();
