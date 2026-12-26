// Tests for the coach's judgement, using the same small Stockfish build the app ships.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { Engine } from '../engine.mjs';
import {
  LEVELS, JUDGE_DEPTH, WIDE_DEPTH, winPercent, advantageWords, describeSwing, lineOutcome, judgeMove, findChance,
  pickReply, slipDue, pickSlip, chanceHint, seeded, playUci,
} from '../../js/coach.js';
import { blank } from '../../js/store.js';

const engine = new Engine({ flavor: 'lite-single', hashMb: 16 });
after(() => engine.quit());
const look = (fen) => engine.analyse(fen, { depth: JUDGE_DEPTH, multipv: 4 });
const fenAfter = (...sans) => { const c = new Chess(); for (const s of sans) c.move(s); return c.fen(); };

/** Judge a move the way the app does: analyse before, analyse after, compare. */
async function judge(fen, san) {
  const c = new Chess(fen);
  const mv = c.move(san);
  const over = c.isGameOver();
  const ended = !over || c.isCheckmate() ? null : c.isStalemate() ? 'stalemate' : 'material';
  return judgeMove(fen, mv.from + mv.to + (mv.promotion || ''), await look(fen), over ? [] : await look(c.fen()), ended);
}

test('advantage bar: winning chances and the words that go with them', () => {
  assert.equal(winPercent({ cp: 0, mate: null }), 50);
  assert.ok(winPercent({ cp: 300, mate: null }) > 70 && winPercent({ cp: 300, mate: null }) < 80);
  assert.equal(winPercent({ cp: null, mate: 3 }), 100);
  assert.equal(winPercent({ cp: null, mate: -2 }), 0);
  assert.equal(advantageWords(50), 'Level game');
  assert.equal(advantageWords(60), 'You are a little better');
  assert.equal(advantageWords(75), 'You are clearly better');
  assert.equal(advantageWords(95), 'You are winning');
  assert.equal(advantageWords(30), 'I am clearly better');
  assert.equal(advantageWords(4), 'I am winning');
});

test('material swings are put into plain words', () => {
  assert.equal(describeSwing({ n: 1 }, {}), 'a knight');
  assert.equal(describeSwing({ r: 1 }, { b: 1 }), 'a rook for a bishop');
  assert.equal(describeSwing({ b: 1, n: 1 }, { b: 1 }), 'a knight', 'like for like cancels');
  assert.equal(describeSwing({ p: 2 }, {}), 'two pawns');
  assert.equal(describeSwing({ q: 1, p: 1 }, {}), 'a queen and a pawn');
  assert.equal(describeSwing({}, { n: 1 }), 'material');
});

test('a line is followed to the end of its captures', () => {
  // 1.e4 d5 2.exd5 Qxd5: a pawn each, nothing gained
  const swap = lineOutcome(fenAfter('e4', 'd5'), ['e4d5', 'd8d5', 'b1c3'], 'w');
  assert.equal(swap.gain, 0);
  assert.equal(swap.plies, 2);
  assert.deepEqual(swap.sans, ['exd5', 'Qxd5']);
  // a pawn takes a bishop for nothing
  const free = lineOutcome(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'Ba6'), ['b7a6', 'd2d3'], 'w');
  assert.equal(free.gain, -3);
  assert.deepEqual(free.lost, { b: 1 });
  assert.deepEqual(free.won, {});
  // promotion counts as a new queen
  const queen = lineOutcome('8/4P1k1/8/8/8/8/8/4K3 w - - 0 1', ['e7e8q', 'g7f6'], 'w');
  assert.equal(queen.queened, 'w');
  assert.ok(queen.gain >= 8);
});

test('judging: the best move is fine, and a hung bishop is called a hung bishop', async () => {
  const italian = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5');
  const best = (await look(italian))[0].move;
  const good = judgeMove(italian, best, await look(italian), await look((() => { const c = new Chess(italian); playUci(c, best); return c.fen(); })()));
  assert.equal(good.grade, 'ok');
  assert.equal(good.drop, 0);

  const hung = await judge(italian, 'Ba6');
  assert.equal(hung.grade, 'blunder');
  assert.equal(hung.kind, 'hangs');
  assert.equal(hung.text, 'That move loses your bishop. I can take it on a6.');
  assert.ok(hung.refutation[0].endsWith('a6'), 'the line shown starts with the capture');
  assert.ok(hung.share < 30, 'the bar swings to the coach');
});

test('judging: mates allowed and mates missed', async () => {
  const scholars = fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4');
  const allowed = await judge(scholars, 'Nf6');
  assert.equal(allowed.kind, 'mated');
  assert.equal(allowed.text, 'That lets me checkmate you on my next move.');
  assert.deepEqual(allowed.refutation, ['h5f7']);

  const missed = await judge(fenAfter('e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6'), 'd3');
  assert.equal(missed.kind, 'missed-mate');
  assert.equal(missed.text, 'You missed a checkmate in one move.');
  assert.deepEqual(missed.better, ['h5f7']);
});

test('judging: a missed win, and a stalemate thrown away', async () => {
  const freeQueen = fenAfter('e4', 'e5', 'Nf3', 'Qh4');
  const missed = await judge(freeQueen, 'a3');
  assert.equal(missed.kind, 'missed-win');
  assert.equal(missed.text, 'You missed a chance to win a queen.');

  const stale = await judge('7k/8/6K1/5Q2/8/8/8/8 w - - 0 1', 'Qf7');
  assert.equal(stale.kind, 'draw');
  assert.equal(stale.grade, 'blunder');
  assert.match(stale.text, /^That is stalemate/);
});

test('judging: no nagging once the game is decided either way', async () => {
  // White is a queen and a rook up; a slow but safe move is not worth a warning
  const won = await judge('6k1/8/8/8/8/8/3Q4/R5K1 w - - 0 1', 'Kf1');
  assert.equal(won.grade, 'ok');
  // White is hopelessly lost whatever happens
  const lost = await judge('6k1/8/8/8/8/5q2/5r2/7K w - - 0 1', 'Kg1');
  assert.equal(lost.grade, 'ok');
});

test('judging: an obvious better move is flagged even when the move played does little harm', async () => {
  // A rook up, with the queen free to take. A quiet pawn move keeps the win, but the queen was there for nothing.
  const queen = await judge('6k1/5ppp/8/3q4/8/8/5PPP/R2Q2K1 w - - 0 1', 'h3');
  assert.ok(['slip', 'mistake', 'blunder'].includes(queen.grade), `grade was ${queen.grade}`);
  assert.equal(queen.kind, 'missed-win');
  assert.equal(queen.text, 'You missed a chance to win a queen.');
  assert.equal(queen.better[0], 'd1d5');
  assert.equal(queen.betterWhy, 'It wins a queen.');
  // Winning easily, with checkmate in one on the board
  const mate = await judge('6k1/5ppp/8/8/8/8/5PPP/R2Q2K1 w - - 0 1', 'h3');
  assert.equal(mate.grade, 'slip');
  assert.equal(mate.kind, 'missed-mate');
  assert.equal(mate.betterWhy, 'It is checkmate.');
  const mated = new Chess('6k1/5ppp/8/8/8/8/5PPP/R2Q2K1 w - - 0 1');
  playUci(mated, mate.better[0]);
  assert.ok(mated.isCheckmate(), 'the better move shown is the checkmate');
  // Taking the queen is right, so nothing is said
  assert.equal((await judge('6k1/5ppp/8/3q4/8/8/5PPP/R2Q2K1 w - - 0 1', 'Qxd5')).grade, 'ok');
  // A queen up already: a spare pawn is not worth stopping the game for
  assert.equal((await judge('6k1/5ppp/8/3p4/8/8/5PPP/3Q2K1 w - - 0 1', 'h3')).grade, 'ok');
  // A sound gambit move that leaves a pawn to be won back later is not a slip
  assert.notEqual((await judge(fenAfter('e4', 'd5', 'exd5'), 'Nf6')).grade, 'slip');
});

test('the coach notices when it has left something to win', async () => {
  const freeQueen = fenAfter('e4', 'e5', 'Nf3', 'Qh4');
  const lines = await look(freeQueen);
  const chance = findChance(freeQueen, lines, 52);
  assert.equal(chance.kind, 'material');
  assert.equal(chance.what, 'a queen');
  assert.equal(chance.bestUci, 'f3h4');
  assert.equal(chanceHint(chance), 'You can win a queen.');
  assert.equal(findChance(freeQueen, lines, 95), null, 'not announced when the player was winning anyway');
  const quiet = fenAfter('e4', 'e5', 'Nf3', 'Nc6');
  assert.equal(findChance(quiet, await look(quiet), 52), null, 'nothing to announce in a normal position');
  assert.equal(chanceHint({ kind: 'mate', mateIn: 1 }), 'There is a checkmate in one move.');
});

test('the coach varies its moves a little, but not when told to play its best', () => {
  const lines = [{ move: 'a', cp: 30, mate: null, pv: [] }, { move: 'b', cp: 20, mate: null, pv: [] }, { move: 'c', cp: -200, mate: null, pv: [] }];
  const seen = new Set();
  const rnd = seeded(5);
  for (let i = 0; i < 60; i++) seen.add(pickReply(lines, LEVELS.steady, { ply: 30, random: rnd }));
  assert.deepEqual([...seen].sort(), ['a', 'b'], 'close moves are both played; the bad one never is');
  assert.equal(pickReply(lines, LEVELS.gentle, { ply: 30, random: () => 0.99, strict: true }), 'a');
  assert.equal(pickReply([{ move: 'm', cp: null, mate: 2, pv: [] }, { move: 'n', cp: 900, mate: null, pv: [] }], LEVELS.gentle, { random: () => 0.99 }), 'm', 'a mate is always played');
});

test('the coach slips only when it should', () => {
  const always = () => 0, never = () => 0.999;
  assert.equal(slipDue({ ply: 4, sinceSlip: 99, cp: 20 }, LEVELS.gentle, always), false, 'not in the first few moves');
  assert.equal(slipDue({ ply: 30, sinceSlip: 1, cp: 20 }, LEVELS.steady, always), false, 'not straight after the last slip');
  assert.equal(slipDue({ ply: 30, sinceSlip: 99, cp: -300 }, LEVELS.steady, always), false, 'not when already losing');
  assert.equal(slipDue({ ply: 30, sinceSlip: 99, cp: null }, LEVELS.steady, always), false, 'not with a mate on the board');
  assert.equal(slipDue({ ply: 30, sinceSlip: 99, cp: 20 }, LEVELS.steady, always), true);
  assert.equal(slipDue({ ply: 30, sinceSlip: 99, cp: 20 }, LEVELS.steady, never), false);
  const count = (level, cp) => { const r = seeded(9); let n = 0; for (let i = 0; i < 400; i++) if (slipDue({ ply: 30, sinceSlip: 99, cp }, level, r)) n++; return n; };
  assert.ok(count(LEVELS.gentle, 0) > count(LEVELS.steady, 0) && count(LEVELS.steady, 0) > count(LEVELS.tough, 0), 'gentler levels slip more');
  assert.ok(count(LEVELS.steady, 400) > count(LEVELS.steady, 0), 'the coach slips more when it is well ahead');
});

test('a chosen slip loses about the right amount and can be punished with a capture or a check', async () => {
  const fen = 'r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 b - - 0 6';
  const wide = await engine.analyse(fen, { depth: WIDE_DEPTH, multipv: 30 });
  for (const level of Object.values(LEVELS)) {
    const move = pickSlip(fen, wide, level, seeded(3));
    if (!move) continue;
    const line = wide.find((l) => l.move === move);
    const loss = wide[0].cp - line.cp;
    assert.ok(loss >= level.loss[0] && loss <= level.loss[1], `${level.name}: loss ${loss} is inside ${level.loss}`);
    const c = new Chess(fen);
    playUci(c, line.pv[0]);
    const punish = playUci(c, line.pv[1]);
    assert.ok(punish.captured || c.inCheck(), `${level.name}: the punishing move is a capture or a check`);
  }
  assert.ok(pickSlip(fen, wide, LEVELS.gentle, seeded(3)), 'there is a slip to choose in a normal middlegame');
  assert.equal(pickSlip(fen, [{ move: 'x', cp: null, mate: 2, pv: [] }], LEVELS.gentle), null);
});

test('saved progress has room for a game against the coach', () => {
  const b = blank();
  assert.equal(b.game, null);
  assert.deepEqual({ played: b.coach.played, won: b.coach.won, drawn: b.coach.drawn, lost: b.coach.lost }, { played: 0, won: 0, drawn: 0, lost: 0 });
});
