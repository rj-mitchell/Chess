#!/usr/bin/env node
// How strong is the coach?  Plays it against Stockfish held to a fixed rating and reports the results.
// With --coached the opponent gets what a learner gets: when the coach would warn about a move, it takes the
// move back and tries a different one (up to twice). Without it, the opponent gets no help at all.
//   node tools/sparring.mjs [--level=steady] [--elo=1320] [--games=8] [--coached]
import { Chess } from 'chess.js';
import { Engine } from './engine.mjs';
import { LEVELS, JUDGE_DEPTH, WIDE_DEPTH, pickReply, slipDue, pickSlip, playUci, seeded, winPercent, judgeMove } from '../js/coach.js';

const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const level = LEVELS[arg('level', 'steady')];
const elo = +arg('elo', 1320);
const games = +arg('games', 8);
const coached = process.argv.includes('--coached');
const MAX_PLIES = 240;

const coach = new Engine({ flavor: 'lite-single', hashMb: 16 });
const rival = new Engine({ flavor: 'lite-single', hashMb: 16 });
await rival.setOptions({ UCI_LimitStrength: true, UCI_Elo: elo });

const tally = { rival: 0, draw: 0, coach: 0 };
let slips = 0, slipsPunished = 0, coachMoves = 0, plies = 0, warnings = 0, takeBacks = 0;
const look = (fen) => coach.analyse(fen, { depth: JUDGE_DEPTH, multipv: 4 });

for (let n = 0; n < games; n++) {
  const coachColour = n % 2 === 0 ? 'b' : 'w';
  const chess = new Chess();
  const seed = 1000 + (n + +arg('skip', 0)) * 37;   // --skip=N plays a different set of games
  let sinceSlip = 99, lastSlipShare = null, result = null;
  while (!chess.isGameOver() && chess.history().length < MAX_PLIES) {
    const ply = chess.history().length;
    const fen = chess.fen();
    if (chess.turn() === coachColour) {
      const lines = await coach.analyse(fen, { depth: JUDGE_DEPTH, multipv: 4 });
      if (lastSlipShare != null) { if (100 - winPercent(lines[0]) >= lastSlipShare + 10) slipsPunished++; lastSlipShare = null; }
      // call it once the coach is hopelessly ahead or behind, to save time
      if (lines[0].mate == null && Math.abs(lines[0].cp) > 900 && ply > 40) { result = lines[0].cp > 0 ? 'coach' : 'rival'; break; }
      const rng = (salt) => seeded(seed + ply * 7919 + salt * 104729);
      let move = null;
      if (slipDue({ ply, sinceSlip, cp: lines[0].cp }, level, rng(1))) {
        const wide = await coach.analyse(fen, { depth: WIDE_DEPTH, multipv: 30 });
        move = pickSlip(fen, wide, level, rng(2));
      }
      if (move) { slips++; sinceSlip = 0; lastSlipShare = 100 - winPercent(lines[0]); } else sinceSlip++;
      move ||= pickReply(lines, level, { ply, random: rng(3) });
      playUci(chess, move);
      coachMoves++;
    } else if (!coached) {
      playUci(chess, await rival.bestMove(fen, { movetime: 120 }));
    } else {
      const before = await look(fen);
      const rejected = [];
      for (let attempt = 0; ; attempt++) {
        const legal = chess.moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion || '')).filter((m) => !rejected.includes(m));
        const move = await rival.bestMove(fen, { movetime: 120, searchmoves: rejected.length ? legal : null });
        const trial = new Chess(fen);
        playUci(trial, move);
        const after = trial.isGameOver() ? [] : await look(trial.fen());
        const verdict = judgeMove(fen, move, before, after, trial.isGameOver() && !trial.isCheckmate() ? 'stalemate' : null);
        const warned = verdict.grade === 'slip' || verdict.grade === 'mistake' || verdict.grade === 'blunder';
        if (warned) warnings++;
        if (warned && attempt < 2 && legal.length > 1) { takeBacks++; rejected.push(move); continue; }
        playUci(chess, move);
        break;
      }
    }
  }
  if (!result) result = chess.isCheckmate() ? (chess.turn() === coachColour ? 'rival' : 'coach') : 'draw';
  tally[result]++;
  plies += chess.history().length;
  console.log(`game ${n + 1}: coach is ${coachColour === 'w' ? 'White' : 'Black'}, ${chess.history().length} plies -> ${result === 'rival' ? `the ${elo} player wins` : result === 'coach' ? 'the coach wins' : 'draw'}`);
}
console.log(`\n${level.name} coach against a ${elo}-rated engine ${coached ? 'that takes back warned moves' : 'with no help'}, ${games} games:`);
console.log(`  the ${elo} player won ${tally.rival}, drew ${tally.draw}, lost ${tally.coach}`);
console.log(`  coach slips: ${slips} in ${coachMoves} moves (one every ${(coachMoves / Math.max(1, slips)).toFixed(1)}), ${slipsPunished} punished; average game ${Math.round(plies / games / 2)} moves`);
if (coached) console.log(`  warnings given: ${warnings}, moves taken back: ${takeBacks}`);
coach.quit(); rival.quit();
