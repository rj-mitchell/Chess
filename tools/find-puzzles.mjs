#!/usr/bin/env node
// Find real-game puzzles to use as lesson examples (needs .cache/puzzles.csv from build-puzzles).
//
//   node tools/find-puzzles.mjs --theme fork --max 1000 --n 15
//   node tools/find-puzzles.mjs --theme pin --theme short --min 900 --max 1200 --piece n
//
//   --theme   Lichess theme tag; repeat to require several (fork, pin, skewer, discoveredAttack, doubleCheck,
//             hangingPiece, trappedPiece, capturingDefender, deflection, attraction, intermezzo, xRayAttack,
//             sacrifice, backRankMate, smotheredMate, arabianMate, anastasiaMate, mateIn1, mateIn2,
//             pawnEndgame, rookEndgame, promotion, advancedPawn, zugzwang, opening, middlegame, endgame,
//             oneMove, short, long, kingsideAttack, exposedKing, quietMove, defensiveMove ...)
//   --not     theme that must be absent (repeatable)
//   --opening opening family tag, e.g. Italian_Game, Sicilian_Defense
//   --min/--max  rating range (default 600-1200)
//   --plies   exact solution length in plies after the opponent's first move (1 = one-move puzzle, 3 = two-move)
//   --piece   the solving move must be made by this piece (p n b r q k)
//   --maxpieces  at most this many pieces on the board (for simple positions)
//   --n       how many to print (default 12);  --skip N to page through
//
// Output is lesson-ready: the FEN is the position the learner sees (after the opponent's first move),
// and the line is in SAN starting with the learner's move.
import { createReadStream, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const FILTERED = join(dirname(fileURLToPath(import.meta.url)), '..', '.cache', 'puzzles.csv');
if (!existsSync(FILTERED)) { console.error('Missing .cache/puzzles.csv (run tools/build-puzzles.mjs with the Lichess database first).'); process.exit(1); }

const args = process.argv.slice(2);
const all = (name) => args.flatMap((a, i) => (a === name ? [args[i + 1]] : []));
const one = (name, d) => all(name)[0] ?? d;
const want = all('--theme'), not = all('--not');
const opening = one('--opening');
const min = +one('--min', 600), max = +one('--max', 1200), n = +one('--n', 12), skip = +one('--skip', 0);
const plies = one('--plies') ? +one('--plies') : null;
const piece = one('--piece');
const maxPieces = one('--maxpieces') ? +one('--maxpieces') : null;

const hits = [];
const rl = createInterface({ input: createReadStream(FILTERED), crlfDelay: Infinity });
for await (const line of rl) {
  const [id, fen, moves, rating, pop, plays, themes, openings] = line.split(',');
  const r = +rating;
  if (r < min || r > max) continue;
  const th = themes.split(' ');
  if (want.some((t) => !th.includes(t)) || not.some((t) => th.includes(t))) continue;
  if (opening && !(openings || '').split(' ').includes(opening)) continue;
  const mv = moves.split(' ');
  if (plies != null && mv.length - 1 !== plies) continue;
  if (maxPieces != null && fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length > maxPieces) continue;
  hits.push({ id, fen, mv, r, pop: +pop, plays: +plays, themes, openings });
}
hits.sort((a, b) => b.pop - a.pop || b.plays - a.plays || (a.id < b.id ? -1 : 1));

let printed = 0, skipped = 0;
for (const h of hits) {
  if (printed >= n) break;
  const c = new Chess(h.fen);
  const play = (u) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  let setup;
  try { setup = play(h.mv[0]); } catch { continue; }
  const start = c.fen();
  const line = [];
  let ok = true;
  for (const u of h.mv.slice(1)) { try { line.push(play(u)); } catch { ok = false; break; } }
  if (!ok) continue;
  if (piece && line[0].piece !== piece) continue;
  if (skipped++ < skip) continue;
  printed++;
  console.log(`#${h.id}  rating ${h.r}  [${h.themes}]${h.openings ? '  opening: ' + h.openings.split(' ')[0] : ''}`);
  console.log(`  opponent just played ${setup.san}; ${start.split(' ')[1] === 'w' ? 'White' : 'Black'} to move`);
  console.log(`  fen:  ${start}`);
  console.log(`  line: ${JSON.stringify(line.map((m) => m.san))}${c.isCheckmate() ? '  (ends in checkmate)' : ''}`);
}
console.log(`\n${hits.length} match(es); showed ${printed}.`);
