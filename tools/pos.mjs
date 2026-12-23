#!/usr/bin/env node
// Inspect a position: board, loose pieces, legal moves, engine lines, tablebase result.
//
//   node tools/pos.mjs "<fen>"                       full report
//   node tools/pos.mjs "<fen>" --moves "Nf7+ Kg8"    play these moves first, then report
//   node tools/pos.mjs "<fen>" --pv 5 --depth 20     more engine lines / deeper
//   node tools/pos.mjs "<fen>" --try "Qxb7 Nd5"      engine score for specific candidate moves
//   node tools/pos.mjs "<fen>" --no-engine           board and facts only
//   node tools/pos.mjs --pgn "1.e4 e5 2.Nf3"         build the position from the start by moves
import { Chess } from 'chess.js';
import { Engine, describe, tablebase } from './engine.mjs';
import { loadFen, ascii, pvToSan, numbered, looseAndHanging, materialCount, isPinned, uciOf, pieces } from './lib.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const has = (name) => args.includes(name);

let chess;
try {
  if (has('--pgn')) {
    chess = new Chess();
    for (const tok of opt('--pgn').replace(/\d+\.(\.\.)?/g, ' ').split(/\s+/).filter(Boolean)) chess.move(tok);
  } else {
    chess = loadFen(args[0]);
  }
  for (const san of (opt('--moves', '') || '').split(/\s+/).filter(Boolean)) chess.move(san);
} catch (e) { console.error('ERROR:', e.message); process.exit(1); }

const fen = chess.fen();
const side = chess.turn() === 'w' ? 'White' : 'Black';
console.log(ascii(chess, 'w'));
console.log(`\nFEN: ${fen}`);
const state = chess.isCheckmate() ? 'CHECKMATE' : chess.isStalemate() ? 'STALEMATE' : chess.inCheck() ? 'in check' : '';
console.log(`${side} to move ${state}`);
const mat = materialCount(chess);
console.log(`Material (pawn=1): White ${mat.w}, Black ${mat.b}`);

const info = looseAndHanging(chess);
const fmt = (x) => `${x.piece}${x.square}`;
const hanging = info.filter((x) => x.hanging);
const cheaper = info.filter((x) => x.attackedByCheaper && !x.hanging);
const undefended = info.filter((x) => x.undefended && !x.hanging);
console.log(`Attacked and undefended: ${hanging.map((x) => `${fmt(x)} (by ${x.attackers.join(',')})`).join('; ') || 'none'}`);
console.log(`Attacked by a cheaper piece: ${cheaper.map((x) => `${fmt(x)} (by ${x.attackers.join(',')})`).join('; ') || 'none'}`);
console.log(`Undefended but not attacked: ${undefended.map(fmt).join(' ') || 'none'}`);
const pinned = pieces(chess).filter((p) => p.type !== 'k' && isPinned(chess, p.square)).map((p) => (p.color === 'w' ? p.type.toUpperCase() : p.type) + p.square);
console.log(`Pinned to the king: ${pinned.join(' ') || 'none'}`);
const legal = chess.moves();
console.log(`Legal moves (${legal.length}): ${legal.join(' ')}`);

if (!has('--no-engine') && legal.length) {
  const engine = new Engine();
  const depth = +opt('--depth', 18);
  const lines = await engine.analyse(fen, { depth, multipv: Math.min(+opt('--pv', 4), legal.length) });
  console.log(`\nEngine (depth ${depth}, score for ${side}):`);
  for (const l of lines) console.log(`  ${describe(l).padStart(7)}  ${numbered(fen, pvToSan(fen, l.pv, 8))}`);
  const tries = (opt('--try', '') || '').split(/\s+/).filter(Boolean);
  for (const san of tries) {
    try {
      const mv = new Chess(fen).move(san);
      const [l] = await engine.analyse(fen, { depth, multipv: 1, searchmoves: [uciOf(mv)] });
      console.log(`  try ${san}: ${describe(l)}  ${numbered(fen, pvToSan(fen, l.pv, 8))}`);
    } catch { console.log(`  try ${san}: not legal`); }
  }
  engine.quit();
  const t = await tablebase(fen);
  if (t) {
    const flip = { win: 'loss', loss: 'win' };
    console.log(`\nTablebase: ${t.category} for ${side}.`);
    console.log('  ' + t.moves.map((m) => `${m.san}=${flip[m.category] || m.category}`).join('  '));
  }
}
