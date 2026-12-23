// Shared chess helpers for the dev tools.
import { Chess } from 'chess.js';

export const FILES = 'abcdefgh';
export const isSquare = (s) => typeof s === 'string' && /^[a-h][1-8]$/.test(s);
export const other = (c) => (c === 'w' ? 'b' : 'w');
export const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

/** Load a FEN strictly: must parse, and the side that just moved must not be in check. */
export function loadFen(fen) {
  let chess;
  try { chess = new Chess(fen); } catch (e) { throw new Error(`bad FEN: ${e.message}`); }
  const mover = chess.turn();
  const waiting = other(mover);
  const king = findKing(chess, waiting);
  if (!king) throw new Error('bad FEN: missing king');
  if (chess.isAttacked(king, mover)) throw new Error('bad FEN: the side not to move is in check');
  return chess;
}

export function findKing(chess, color) {
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === color) return p.square;
  return null;
}

export function pieces(chess) {
  const out = [];
  for (const row of chess.board()) for (const p of row) if (p) out.push(p);
  return out;
}

export function uciOf(move) { return move.from + move.to + (move.promotion || ''); }

/** Play a SAN move, returning the verbose move, or throw a readable error. */
export function playSan(chess, san) {
  try { return chess.move(san, { strict: false }); }
  catch { throw new Error(`illegal move "${san}" in ${chess.fen()} (legal: ${chess.moves().join(' ')})`); }
}

export function playUci(chess, uci) {
  return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
}

/** Convert a UCI principal variation into SAN from the given FEN. */
export function pvToSan(fen, pv, max = 8) {
  const c = new Chess(fen);
  const out = [];
  for (const u of pv.slice(0, max)) {
    try { out.push(playUci(c, u).san); } catch { break; }
  }
  return out;
}

/** Number SAN moves for display: "1.e4 e5 2.Nf3" (handles Black to move first). */
export function numbered(fen, sans) {
  const parts = fen.split(' ');
  let n = +parts[5] || 1;
  let white = parts[1] === 'w';
  const out = [];
  sans.forEach((s, i) => {
    if (white) out.push(`${n}.${s}`);
    else { out.push(i === 0 ? `${n}...${s}` : s); n++; }
    white = !white;
  });
  return out.join(' ');
}

export function ascii(chess, orientation = 'w') {
  const rows = chess.board();
  const lines = [];
  const rankIdx = orientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const fileIdx = orientation === 'w' ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  for (const r of rankIdx) {
    const cells = fileIdx.map((f) => {
      const p = rows[r][f];
      return p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : '.';
    });
    lines.push(`${8 - r} ${cells.join(' ')}`);
  }
  lines.push('  ' + fileIdx.map((f) => FILES[f]).join(' '));
  return lines.join('\n');
}

/** Pieces that are attacked and either undefended or attacked by something cheaper. */
export function looseAndHanging(chess) {
  const out = [];
  for (const p of pieces(chess)) {
    if (p.type === 'k') continue;
    const att = chess.attackers(p.square, other(p.color));
    const def = chess.attackers(p.square, p.color);
    const cheapest = att.length ? Math.min(...att.map((s) => PIECE_VALUE[chess.get(s).type])) : null;
    out.push({
      square: p.square, piece: p.color === 'w' ? p.type.toUpperCase() : p.type, color: p.color,
      attackers: att, defenders: def,
      undefended: def.length === 0,
      hanging: att.length > 0 && def.length === 0,
      attackedByCheaper: cheapest != null && cheapest < PIECE_VALUE[p.type],
    });
  }
  return out;
}

/** Is the piece on `square` absolutely pinned (moving it off its line would expose its own king)? */
export function isPinned(chess, square) {
  const p = chess.get(square);
  if (!p || p.type === 'k') return false;
  const king = findKing(chess, p.color);
  const enemy = other(p.color);
  const before = chess.attackers(king, enemy).length;
  const c = new Chess(chess.fen(), { skipValidation: true });
  c.remove(square);
  return c.attackers(king, enemy).length > before;
}

export function materialCount(chess) {
  const m = { w: 0, b: 0 };
  for (const p of pieces(chess)) if (p.type !== 'k') m[p.color] += PIECE_VALUE[p.type];
  return m;
}

export function wordCount(s) { return (s || '').trim().split(/\s+/).filter(Boolean).length; }
