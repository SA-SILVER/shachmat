// Minimal, complete chess rules engine (0x88-free, simple 8x8 arrays).
// Squares: index 0..63, 0 = a8, 7 = h8, 56 = a1, 63 = h1.
(function (root) {
  'use strict';
  const FILES = 'abcdefgh';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const sqName = (i) => FILES[i & 7] + (8 - (i >> 3));
  const sqIndex = (s) => (8 - parseInt(s[1], 10)) * 8 + FILES.indexOf(s[0]);
  const fileOf = (i) => i & 7;
  const rankOf = (i) => 7 - (i >> 3); // 0 = rank 1
  const colorOf = (p) => (p === p.toUpperCase() ? 'w' : 'b');
  const KN = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const KG = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  const DIAG = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const ORTH = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  function Game(fen) { this.load(fen || START); }

  Game.prototype.load = function (fen) {
    const parts = fen.trim().split(/\s+/);
    const b = new Array(64).fill(null);
    let i = 0;
    for (const ch of parts[0]) {
      if (ch === '/') continue;
      if (/\d/.test(ch)) i += +ch; else b[i++] = ch;
    }
    if (i !== 64) throw new Error('bad fen');
    this.board = b;
    this.turn = parts[1] || 'w';
    this.castling = parts[2] && parts[2] !== '-' ? parts[2] : '';
    this.ep = parts[3] && parts[3] !== '-' ? sqIndex(parts[3]) : -1;
    this.half = parts[4] ? +parts[4] : 0;
    this.full = parts[5] ? +parts[5] : 1;
    this.history = [];
    this.positions = [this.posKey()];
    // sanitize castling rights against actual pieces
    let c = '';
    if (this.castling.includes('K') && b[60] === 'K' && b[63] === 'R') c += 'K';
    if (this.castling.includes('Q') && b[60] === 'K' && b[56] === 'R') c += 'Q';
    if (this.castling.includes('k') && b[4] === 'k' && b[7] === 'r') c += 'k';
    if (this.castling.includes('q') && b[4] === 'k' && b[0] === 'r') c += 'q';
    this.castling = c;
    return this;
  };

  Game.prototype.fen = function () {
    let s = '';
    for (let r = 0; r < 8; r++) {
      let e = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.board[r * 8 + f];
        if (!p) e++; else { if (e) { s += e; e = 0; } s += p; }
      }
      if (e) s += e;
      if (r < 7) s += '/';
    }
    return s + ' ' + this.turn + ' ' + (this.castling || '-') + ' ' +
      (this.ep >= 0 ? sqName(this.ep) : '-') + ' ' + this.half + ' ' + this.full;
  };
  Game.prototype.posKey = function () { return this.fen().split(' ').slice(0, 4).join(' '); };

  Game.prototype.kingSq = function (c) {
    const k = c === 'w' ? 'K' : 'k';
    return this.board.indexOf(k);
  };

  // Is square sq attacked by color 'by'?
  Game.prototype.attacked = function (sq, by) {
    const b = this.board, r = sq >> 3, f = sq & 7;
    const at = (rr, ff) => (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) ? b[rr * 8 + ff] : undefined;
    const isBy = (p) => p && colorOf(p) === by;
    // pawns
    const pr = by === 'w' ? r + 1 : r - 1;
    for (const df of [-1, 1]) { const p = at(pr, f + df); if (isBy(p) && p.toLowerCase() === 'p') return true; }
    for (const [dr, df] of KN) { const p = at(r + dr, f + df); if (isBy(p) && p.toLowerCase() === 'n') return true; }
    for (const [dr, df] of KG) { const p = at(r + dr, f + df); if (isBy(p) && p.toLowerCase() === 'k') return true; }
    for (const [dr, df] of DIAG) {
      let rr = r + dr, ff = f + df;
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        const p = b[rr * 8 + ff];
        if (p) { if (isBy(p) && 'bq'.includes(p.toLowerCase())) return true; break; }
        rr += dr; ff += df;
      }
    }
    for (const [dr, df] of ORTH) {
      let rr = r + dr, ff = f + df;
      while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
        const p = b[rr * 8 + ff];
        if (p) { if (isBy(p) && 'rq'.includes(p.toLowerCase())) return true; break; }
        rr += dr; ff += df;
      }
    }
    return false;
  };

  Game.prototype.inCheck = function (c) {
    c = c || this.turn;
    const k = this.kingSq(c);
    return k >= 0 && this.attacked(k, c === 'w' ? 'b' : 'w');
  };

  Game.prototype.pseudo = function () {
    const b = this.board, me = this.turn, opp = me === 'w' ? 'b' : 'w';
    const mv = [];
    const add = (from, to, extra) => mv.push(Object.assign({ from, to, piece: b[from], captured: b[to] || null }, extra || {}));
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq];
      if (!p || colorOf(p) !== me) continue;
      const t = p.toLowerCase(), r = sq >> 3, f = sq & 7;
      if (t === 'p') {
        const dir = me === 'w' ? -1 : 1, startR = me === 'w' ? 6 : 1, lastR = me === 'w' ? 0 : 7;
        const one = sq + dir * 8;
        const pushP = (from, to, extra) => {
          if ((to >> 3) === lastR) for (const pr of 'qrbn') add(from, to, Object.assign({ promotion: pr }, extra));
          else add(from, to, extra);
        };
        if (one >= 0 && one < 64 && !b[one]) {
          pushP(sq, one);
          const two = sq + dir * 16;
          if (r === startR && !b[two]) add(sq, two, { double: true });
        }
        for (const df of [-1, 1]) {
          const ff = f + df, rr = r + dir;
          if (ff < 0 || ff > 7 || rr < 0 || rr > 7) continue;
          const to = rr * 8 + ff;
          if (b[to] && colorOf(b[to]) === opp) pushP(sq, to);
          else if (to === this.ep) add(sq, to, { enpassant: true, captured: me === 'w' ? 'p' : 'P' });
        }
      } else if (t === 'n' || t === 'k') {
        for (const [dr, df] of (t === 'n' ? KN : KG)) {
          const rr = r + dr, ff = f + df;
          if (rr < 0 || rr > 7 || ff < 0 || ff > 7) continue;
          const to = rr * 8 + ff;
          if (!b[to] || colorOf(b[to]) === opp) add(sq, to);
        }
        if (t === 'k') {
          const home = me === 'w' ? 60 : 4;
          if (sq === home && !this.attacked(sq, opp)) {
            const K = me === 'w' ? 'K' : 'k', Q = me === 'w' ? 'Q' : 'q';
            if (this.castling.includes(K) && !b[home + 1] && !b[home + 2] &&
              !this.attacked(home + 1, opp) && !this.attacked(home + 2, opp)) add(sq, home + 2, { castle: 'K' });
            if (this.castling.includes(Q) && !b[home - 1] && !b[home - 2] && !b[home - 3] &&
              !this.attacked(home - 1, opp) && !this.attacked(home - 2, opp)) add(sq, home - 2, { castle: 'Q' });
          }
        }
      } else {
        const dirs = t === 'b' ? DIAG : t === 'r' ? ORTH : DIAG.concat(ORTH);
        for (const [dr, df] of dirs) {
          let rr = r + dr, ff = f + df;
          while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
            const to = rr * 8 + ff;
            if (b[to]) { if (colorOf(b[to]) === opp) add(sq, to); break; }
            add(sq, to);
            rr += dr; ff += df;
          }
        }
      }
    }
    return mv;
  };

  Game.prototype._apply = function (m) {
    const b = this.board, me = this.turn;
    const undo = { m, castling: this.castling, ep: this.ep, half: this.half, full: this.full };
    b[m.to] = m.promotion ? (me === 'w' ? m.promotion.toUpperCase() : m.promotion) : b[m.from];
    b[m.from] = null;
    if (m.enpassant) b[m.to + (me === 'w' ? 8 : -8)] = null;
    if (m.castle) {
      const home = me === 'w' ? 60 : 4;
      if (m.castle === 'K') { b[home + 1] = b[home + 3]; b[home + 3] = null; }
      else { b[home - 1] = b[home - 4]; b[home - 4] = null; }
    }
    let c = this.castling;
    const strip = (chars) => { for (const ch of chars) c = c.replace(ch, ''); };
    if (m.piece === 'K') strip('KQ'); if (m.piece === 'k') strip('kq');
    for (const s of [m.from, m.to]) {
      if (s === 63) strip('K'); if (s === 56) strip('Q'); if (s === 7) strip('k'); if (s === 0) strip('q');
    }
    this.castling = c;
    this.ep = m.double ? (m.from + m.to) / 2 : -1;
    this.half = (m.piece.toLowerCase() === 'p' || m.captured) ? 0 : this.half + 1;
    if (me === 'b') this.full++;
    this.turn = me === 'w' ? 'b' : 'w';
    return undo;
  };
  Game.prototype._unapply = function (u) {
    const b = this.board, m = u.m;
    this.turn = this.turn === 'w' ? 'b' : 'w';
    const me = this.turn;
    b[m.from] = m.piece;
    b[m.to] = m.enpassant ? null : m.captured;
    if (m.enpassant) b[m.to + (me === 'w' ? 8 : -8)] = m.captured;
    if (m.castle) {
      const home = me === 'w' ? 60 : 4;
      if (m.castle === 'K') { b[home + 3] = b[home + 1]; b[home + 1] = null; }
      else { b[home - 4] = b[home - 1]; b[home - 1] = null; }
    }
    this.castling = u.castling; this.ep = u.ep; this.half = u.half; this.full = u.full;
  };

  Game.prototype.moves = function () {
    const me = this.turn, out = [];
    for (const m of this.pseudo()) {
      const u = this._apply(m);
      if (!this.inCheck(me)) out.push(m);
      this._unapply(u);
    }
    return out;
  };

  Game.prototype.san = function (m, legal) {
    legal = legal || this.moves();
    let s;
    const t = m.piece.toLowerCase();
    if (m.castle) s = m.castle === 'K' ? 'O-O' : 'O-O-O';
    else if (t === 'p') {
      s = (m.captured ? FILES[m.from & 7] + 'x' : '') + sqName(m.to) + (m.promotion ? '=' + m.promotion.toUpperCase() : '');
    } else {
      const amb = legal.filter((x) => x.piece === m.piece && x.to === m.to && x.from !== m.from);
      let dis = '';
      if (amb.length) {
        const sameFile = amb.some((x) => (x.from & 7) === (m.from & 7));
        const sameRank = amb.some((x) => (x.from >> 3) === (m.from >> 3));
        if (!sameFile) dis = FILES[m.from & 7];
        else if (!sameRank) dis = String(8 - (m.from >> 3));
        else dis = sqName(m.from);
      }
      s = t.toUpperCase() + dis + (m.captured ? 'x' : '') + sqName(m.to);
    }
    const u = this._apply(m);
    const chk = this.inCheck();
    const mate = chk && this.moves().length === 0;
    this._unapply(u);
    return s + (mate ? '#' : chk ? '+' : '');
  };

  Game.prototype.move = function (m) {
    // m may be {from,to,promotion} with square names/indices, a SAN string, or a uci string
    const legal = this.moves();
    let found = null;
    if (typeof m === 'string') {
      const clean = (x) => x.replace(/[+#!?]/g, '').replace('0-0-0', 'O-O-O').replace('0-0', 'O-O');
      const uci = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m);
      for (const x of legal) {
        if (uci) {
          if (sqName(x.from) + sqName(x.to) + (x.promotion || '') === m ||
            (!m[4] && x.promotion === 'q' && sqName(x.from) + sqName(x.to) === m)) { found = x; break; }
        } else if (clean(this.san(x, legal)) === clean(m)) { found = x; break; }
      }
    } else {
      const from = typeof m.from === 'string' ? sqIndex(m.from) : m.from;
      const to = typeof m.to === 'string' ? sqIndex(m.to) : m.to;
      found = legal.find((x) => x.from === from && x.to === to && (!x.promotion || x.promotion === (m.promotion || 'q'))) || null;
    }
    if (!found) return null;
    const san = this.san(found, legal);
    const u = this._apply(found);
    u.san = san;
    this.history.push(u);
    this.positions.push(this.posKey());
    return Object.assign({ san, uci: sqName(found.from) + sqName(found.to) + (found.promotion || '') }, found,
      { fromName: sqName(found.from), toName: sqName(found.to) });
  };
  Game.prototype.undo = function () {
    const u = this.history.pop();
    if (!u) return null;
    this.positions.pop();
    this._unapply(u);
    return u;
  };
  Game.prototype.sanHistory = function () { return this.history.map((u) => u.san); };

  Game.prototype.insufficient = function () {
    const pcs = this.board.map((p, i) => p && { p, i }).filter(Boolean).filter((x) => x.p.toLowerCase() !== 'k');
    if (pcs.length === 0) return true;
    if (pcs.length === 1 && 'nb'.includes(pcs[0].p.toLowerCase())) return true;
    if (pcs.every((x) => x.p.toLowerCase() === 'b')) {
      const col = new Set(pcs.map((x) => ((x.i >> 3) + (x.i & 7)) % 2));
      if (col.size === 1) return true;
    }
    return false;
  };
  Game.prototype.repetition = function () {
    const k = this.positions[this.positions.length - 1];
    return this.positions.filter((x) => x === k).length >= 3;
  };
  // returns null if game not over, else {result:'1-0'|'0-1'|'1/2-1/2', reason}
  Game.prototype.status = function () {
    const n = this.moves().length;
    if (n === 0) {
      if (this.inCheck()) return { result: this.turn === 'w' ? '0-1' : '1-0', reason: 'mate' };
      return { result: '1/2-1/2', reason: 'stalemate' };
    }
    if (this.insufficient()) return { result: '1/2-1/2', reason: 'material' };
    if (this.half >= 100) return { result: '1/2-1/2', reason: 'fifty' };
    if (this.repetition()) return { result: '1/2-1/2', reason: 'repetition' };
    return null;
  };
  Game.prototype.get = function (s) { return this.board[typeof s === 'string' ? sqIndex(s) : s]; };

  const api = { Game, START, sqName, sqIndex, fileOf, rankOf, colorOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ChessCore = api;
})(this);
