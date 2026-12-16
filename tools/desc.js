// Descriptive notation -> legal move resolver (for data preparation only).
const { Game, sqName } = require('./chess-core.js');
const PIECE = { K: 'k', Q: 'q', R: 'r', B: 'b', Kt: 'n', N: 'n', P: 'p' };
const FILEW = { R: [0, 7], Kt: [1, 6], N: [1, 6], B: [2, 5], Q: [3], K: [4] };

function norm(s) {
  return s.replace(/[_*]/g, '').replace(/\s+/g, ' ').replace(/\s*-\s*/g, ' - ').replace(/\s*x\s*/g, ' x ').trim();
}
// parse a square spec like "K B 3", "Q 4", "Kt 5", "R 8" relative to color
function squaresFor(spec, color) {
  const t = spec.replace(/([A-Za-z])(\d)/g, '$1 $2').trim().split(/\s+/);
  const rank = parseInt(t[t.length - 1], 10);
  if (!rank) return null;
  const words = t.slice(0, -1);
  let files;
  if (words.length === 1) {
    const w = words[0];
    files = FILEW[w]; if (!files) return null;
  } else if (words.length === 2) {
    const side = words[0], w = words[1];
    const f = FILEW[w]; if (!f || !'KQ'.includes(side)) return null;
    files = f.length === 1 ? f : [side === 'Q' ? f[0] : f[1]];
  } else return null;
  const realRank = color === 'w' ? rank : 9 - rank;
  return files.map((f) => (8 - realRank) * 8 + f);
}
// piece designator: "P", "K B P", "Q P", "Kt", "K Kt", "Q R", "R P", "B P" ...
function pieceFilter(spec, noSide) {
  const t = spec.trim().split(' ').filter(Boolean);
  if (!t.length) return null;
  const last = t[t.length - 1];
  const type = PIECE[last];
  if (!type) return null;
  const quals = t.slice(0, -1);
  return (sq, piece) => {
    if (piece.toLowerCase() !== type) return false;
    const f = sq & 7;
    if (!quals.length) return true;
    if (type === 'p') {
      // pawn file qualifiers: "K B P" (f), "Q P"(d), "K P"(e), "R P"(a/h), "Kt P", "Q Kt P"
      let files;
      if (quals.length === 1) files = FILEW[quals[0]];
      else { const fw = FILEW[quals[1]]; files = fw && (fw.length === 1 ? fw : [quals[0] === 'Q' ? fw[0] : fw[1]]); }
      return files ? files.includes(f) : true;
    }
    // "K Kt", "Q R", "K B": loose: kingside piece on files e-h, queenside on a-d (original-side heuristic)
    if (!noSide && quals.length === 1 && 'KQ'.includes(quals[0])) return quals[0] === 'K' ? f >= 4 : f <= 3;
    return true;
  };
}

function resolve(g, raw, origin) {
  const wantCheck = /\b(ch|mate)\b/.test(raw);
  const r0 = resolve0(g, raw, origin);
  if (r0.length <= 1) return r0;
  const byChk = r0.filter((m) => { const u = g._apply(m); const c = g.inCheck(); g._unapply(u); return c === wantCheck; });
  return byChk.length ? byChk : r0;
}
function resolve0(g, raw, origin) {
  let s = norm(raw).replace(/\b(ch|dis\.? ch|dbl\.? ch|mate|e\.p\.)\b/g, '').replace(/[!?]+/g, '').replace(/[.,;]+$/, '').trim();
  const legal = g.moves();
  const color = g.turn;
  if (/^(Castles|O ?- ?O)$/i.test(s) || /^castles$/i.test(s) || s === 'O - O') return legal.filter((m) => m.castle === 'K');
  if (/^(Q R Castles|Castles Q R|O - O - O|Castles \(Q R\))$/i.test(s)) return legal.filter((m) => m.castle === 'Q');
  if (/^Castles/i.test(s)) {
    const k = legal.filter((m) => m.castle);
    return k;
  }
  let promo = null;
  const pm = s.match(/\s*(?:\(|=\s*)(Q|R|B|Kt|N)\)?$/);
  if (pm && /- .*\d/.test(s.replace(pm[0], '')) || (pm && / x /.test(s))) { promo = PIECE[pm[1]]; s = s.replace(pm[0], '').trim(); }
  // from-square disambiguation like "R (Q 1) - K 1" or "Kt (B 3) - Q 2"
  let fromSq = null;
  const fm = s.match(/^([A-Za-z ]+?)\s*\(([KQRBNt ]+\d)\)\s*([-x].*)$/);
  if (fm) { fromSq = squaresFor(fm[2], color); s = fm[1].trim() + ' ' + fm[3]; s = norm(s); }
  let m = s.match(/^(.+?) - (.+)$/), cap = false;
  if (!m) { m = s.match(/^(.+?) x (.+)$/); cap = true; }
  if (!m) return [];
  const pf = pieceFilter(m[1], !!origin);
  if (!pf) return [];
  let target = m[2].trim();
  // capture target maybe "P (K 4)" or "Kt ch"
  let tsq = null, tpf = null;
  const tm = target.match(/^(.*?)\s*\(([KQRBNt ]+\d)\)$/);
  if (cap && tm) { tpf = pieceFilter(tm[1]); tsq = squaresFor(tm[2], color); }
  else if (cap) { tpf = pieceFilter(target); if (!tpf) tsq = squaresFor(target, color); }
  else tsq = squaresFor(target, color);
  let res = legal.filter((x) => pf(x.from, x.piece));
  const q = m[1].trim().split(' ');
  if (origin && q.length === 2 && 'KQ'.includes(q[0]) && ['R','Kt','N','B'].includes(q[1])) {
    const want = q[0] === 'K' ? (f) => f >= 4 : (f) => f <= 3;
    const r2 = res.filter((x) => origin[x.from] != null && want(origin[x.from] & 7));
    if (r2.length) res = r2;
  }
  if (fromSq) res = res.filter((x) => fromSq.includes(x.from));
  if (cap) res = res.filter((x) => x.captured);
  else res = res.filter((x) => !x.captured);
  if (tsq) res = res.filter((x) => tsq.includes(x.to));
  if (tpf) res = res.filter((x) => tpf(x.enpassant ? x.to + (color === 'w' ? 8 : -8) : x.to, x.captured));
  if (promo) res = res.filter((x) => x.promotion === promo);
  else res = res.filter((x) => !x.promotion || x.promotion === 'q');
  return res;
}

// Parse a move sequence string like "1 R - R 7, K - Kt 1; 2 K - Kt 2" or "6...K - Kt 1; 7 R - Q B 7"
const SQ = '(?:[KQ]\\s*(?:R|Kt|N|B)\\s*[1-8]|(?:R|Kt|N|B|K|Q)\\s*[1-8])';
const PCS = '(?:(?:[KQ]\\s+)?(?:(?:R|Kt|N|B|K|Q)\\s+)?(?:P|R|Kt|N|B|Q|K))';
const PROMO = '(?:\\s*(?:\\(|=\\s*)(?:Q|R|B|Kt|N)\\)?)?';
const MOVE_RE = new RegExp('(?:Q\\s*R\\s*Castles|Castles(?:\\s*\\(?\\s*Q\\s*R\\s*\\)?)?|O\\s*-\\s*O(?:\\s*-\\s*O)?|' +
  PCS + '(?:\\s*\\(' + SQ + '\\))?\\s*-\\s*' + SQ + PROMO + '|' +
  PCS + '(?:\\s*\\(' + SQ + '\\))?\\s*x\\s*(?:' + SQ + '|' + PCS + '(?:\\s*\\(' + SQ + '\\))?)' + PROMO + ')', 'g');
function tokenize(seq) {
  const s = seq.replace(/\{\d+\}/g, ' ').replace(/\n/g, ' ');
  return (s.match(MOVE_RE) || []).map((x) => x.trim());
}

function convert(fen, seq, opts) {
  const g = new Game(fen);
  const out = [];
  for (const tok of tokenize(seq)) {
    const c = resolve(g, tok);
    if (c.length !== 1) {
      out.push({ tok, error: c.length ? 'ambiguous: ' + c.map((x) => g.san(x)).join('/') : 'no match', fen: g.fen() });
      if (!(opts && opts.lenient && c.length)) return { ok: false, moves: out, fen: g.fen() };
    }
    const san = g.san(c[0]);
    g.move(san);
    out.push({ tok, san });
  }
  return { ok: true, moves: out, fen: g.fen(), game: g };
}
function moveOrigin(origin, m) {
  const o = origin.slice(); o[m.to] = o[m.from]; o[m.from] = null;
  if (m.castle) { const home = m.from; if (m.castle === 'K') { o[home + 1] = o[home + 3]; o[home + 3] = null; } else { o[home - 1] = o[home - 4]; o[home - 4] = null; } }
  return o;
}
module.exports = { moveOrigin, resolve, convert, tokenize, squaresFor };

if (require.main === module) {
  const [fen, seq] = process.argv.slice(2);
  const r = convert(fen, seq);
  console.log(r.moves.map((m) => m.san || ('!!' + m.tok + ' ' + m.error)).join(' '));
  console.log(r.fen);
}
