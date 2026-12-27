// Tests for the coach's judgement, using the same small Stockfish build the app ships.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { Engine } from '../engine.mjs';
import {
  LEVELS, JUDGE_DEPTH, WIDE_DEPTH, winPercent, advantageWords, describeSwing, lineOutcome, judgeMove, findChance,
  pickReply, slipDue, pickSlip, chanceHint, seeded, playUci, tellLine, shownLine, imbalance, materialWords, slipLine,
} from '../../js/coach.js';
import { moveFacts, explainWeaker, explainIdea, givesUp, compensation, passFen } from '../../js/explain.js';
import { swapStory, bearingOn } from '../../js/coach.js';
import { gameReview, gameStats } from '../../js/review.js';
import { readFileSync } from 'node:fs';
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

test('a line is put into words, one sentence a move', () => {
  // the player is White and has just left a bishop on a6
  const hung = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'Ba6');
  assert.deepEqual(tellLine(hung, ['b7a6'], 'w'), ['I take your bishop on a6 with my pawn.']);
  // a swap: take, take back
  const swap = fenAfter('e4', 'd5');
  assert.deepEqual(tellLine(swap, ['e4d5', 'd8d5'], 'w'), ['You take my pawn on d5 with your pawn.', 'I take back with my queen.']);
  // a knight fork: check, the king steps away, the rook goes
  const fork = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1';
  assert.deepEqual(tellLine(fork, ['b5c7', 'e8d7', 'c7a8'], 'w'), [
    'You move your knight to c7. It is check, and your knight attacks my rook as well.',
    'I must get out of check. Say I move my king to d7.',
    'Then you take my rook on a8 with your knight.',
  ]);
  // checkmate is named
  assert.deepEqual(tellLine('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', ['a1a8'], 'w'), ['You move your rook to a8. That is checkmate.']);
});

test('a shown line stops when the point is made', () => {
  // The coach takes a knight, and the engine line then drifts into a queen swap: only the capture is shown.
  const fen = fenAfter('e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be2', 'e5', 'Nb3', 'Be7', 'O-O', 'O-O', 'Be3', 'Be6', 'Nc5');
  const shown = shownLine(fen, ['d6c5', 'd1d8', 'f8d8', 'a2a3'], 'w');
  assert.deepEqual(shown.line, ['d6c5']);
  assert.equal(shown.gain, -3);
  assert.equal(shown.simple, true);
  // A capture that only turns up five moves into a line is not counted at all.
  const late = shownLine(fenAfter('e4', 'e5'), ['g1f3', 'b8c6', 'f1c4', 'f8c5', 'c2c3', 'g8f6', 'd2d4', 'e5d4'], 'w');
  assert.equal(late.gain, 0);
  assert.equal(late.plies, 0);
});

test('judging: nothing is called a loss unless it is lost within a few moves', async () => {
  // Retreating the knight to g1 is poor, but no piece falls: the coach must not claim that one does.
  const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5');
  const back = await judge(fen, 'Ng1');
  assert.notEqual(back.kind, 'hangs', back.text);
  assert.equal(back.better.length, 1, 'a quiet better move is shown as one move, not a long line');
  // A real hang is still explained, with a line no longer than the capture itself
  const hang = await judge(fen, 'Ba6');
  assert.equal(hang.kind, 'hangs');
  assert.equal(hang.refutation.length, 1);
  assert.equal(hang.refutationEnd, 'So I win a bishop.');
  assert.equal(hang.betterWhy, 'It keeps your pieces safe.');
});

const italian = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5');
const friedLiver = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Ng5', 'd5', 'exd5', 'Nxd5');
const ids = (facts) => facts.map((f) => f.id);

test('reasons: what is wrong with a quiet move, read off the board', () => {
  const facts = (fen, san) => { const c = new Chess(fen); const m = c.move(san); return moveFacts(fen, m.from + m.to, 'w'); };
  assert.ok(ids(facts(italian, 'Bd3').bad).includes('blocks-pawn'));
  assert.match(facts(italian, 'Bd3').bad[0].text, /in front of your d-pawn/);
  assert.ok(ids(facts(italian, 'Ke2').bad).includes('king-walk'));
  assert.equal(facts(italian, 'Ke2').bad[0].lesson, 'king-safety');
  assert.ok(ids(facts(italian, 'Na3').bad).includes('rim'));
  assert.ok(ids(facts(italian, 'h4').bad).includes('flank-pawn'));
  assert.ok(ids(facts(italian, 'Ng1').bad).includes('backwards'));
  assert.ok(ids(facts(italian, 'Ba6').bad).includes('loose-a6'), 'a piece left to be taken is named');
  // sound moves have nothing against them
  assert.deepEqual(facts(italian, 'c3').bad, []);
  assert.deepEqual(facts(italian, 'O-O').bad, []);
  assert.deepEqual(facts(italian, 'd3').bad, []);
  // a pawn pushed from in front of a castled king
  const castled = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6', 'd3', 'd6');
  assert.ok(ids(facts(castled, 'g4').bad).includes('shelter'));
  assert.ok(!ids(facts(castled, 'h3').bad).includes('shelter'), 'one step with the h-pawn is a normal move');
});

test('reasons: what a good move does, read off the board', () => {
  const good = (fen, uci, me, pv) => ids(moveFacts(fen, uci, me, pv).good);
  assert.ok(good(italian, 'e1g1', 'w').includes('castle'));
  assert.ok(good(italian, 'b1c3', 'w').includes('develops'));
  // c3 gets ready for d4, as the engine's line shows
  const prep = moveFacts(italian, 'c2c3', 'w', ['c2c3', 'g8f6', 'd2d4']).good.find((f) => f.id === 'prepares');
  assert.match(prep.text, /gets ready for d4/);
  // a knight on d5 that no pawn can chase away
  const sicilian = fenAfter('e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be2', 'e5', 'Nb3', 'Be7', 'O-O', 'O-O', 'Be3', 'Be6');
  assert.ok(good(sicilian, 'c3d5', 'w').includes('outpost'));
  // a bishop pinning a knight to the queen, said in the coach's voice when the coach plays it
  const pin = moveFacts(fenAfter('e4', 'e5', 'Nf3', 'd6', 'd4'), 'c8g4', 'w').good.find((f) => f.id === 'pin');
  assert.equal(pin.text, 'It pins your knight to your queen.');
  // a knight fork is a fork
  assert.ok(good('r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1', 'b5c7', 'w').includes('fork'));
  // but a knight that can simply be taken does not "attack" anything: Nxf7 here is a sacrifice, not a fork
  assert.ok(!good(friedLiver, 'g5f7', 'w').includes('fork'));
  assert.equal(givesUp(friedLiver, 'g5f7'), true);
  assert.equal(givesUp(italian, 'c2c3'), false);
  assert.equal(givesUp(italian, 'c4f7'), true);
});

test('reasons: what a sacrifice buys', () => {
  const c = new Chess(friedLiver);
  for (const san of ['Nxf7', 'Kxf7', 'Qf3+', 'Ke6']) c.move(san);
  const got = compensation(c, 'w');
  assert.ok(got.some((t) => t.includes('dragged out to e6')), got.join(' | '));
  assert.ok(got.some((t) => t === 'my knight on d5 is pinned and cannot move'), got.join(' | '));
  // nothing is claimed in a quiet position
  assert.deepEqual(compensation(new Chess(italian), 'w'), []);
  // passing the move: not allowed when a king is in check
  assert.equal(passFen(italian).split(' ')[1], 'b');
  assert.equal(passFen(c.fen()) && passFen(c.fen()).split(' ')[1], 'b');
  assert.equal(passFen(fenAfter('e4', 'e5', 'Bc4', 'Nc6', 'Bxf7+')), null);
});

test('judging: a quiet mistake is explained, and a missed sacrifice is shown to the end', async () => {
  // losing the right to castle, for nothing
  const fen = italian;
  const c = new Chess(fen); c.move('Ke2');
  const before = await look(fen), after = await look(c.fen());
  const verdict = judgeMove(fen, 'e1e2', before, after);
  assert.equal(verdict.kind, 'weaker');
  assert.ok(['mistake', 'blunder'].includes(verdict.grade), verdict.grade);
  const why = explainWeaker(fen, 'e1e2', before, after);
  assert.match(why.why[0], /can never castle/);
  assert.equal(why.lesson, 'king-safety');
  assert.match(why.better[0], / was better\. /);
  // the knight sacrifice on f7: the idea is followed with the engine and told in words
  const lines = await look(friedLiver);
  const idea = await explainIdea(friedLiver, 'g5f7', ['g5f7', 'e8f7', 'd1f3', 'f7e6'], 'w', (f, o) => engine.analyse(f, o));
  assert.ok(idea, 'there is something to say about Nxf7');
  assert.equal(idea.line[0], 'g5f7');
  assert.equal(idea.told[0], 'You take my pawn on f7 with your knight.');
  assert.ok(idea.line.length >= 3 && idea.end.length >= 1, JSON.stringify(idea));
  assert.match(idea.intro, /Nxf7/);
  assert.ok(lines.length > 0);
});

test('judging: a swap is not a loss', () => {
  // White takes the queen on d4 and the rook takes back: queens are swapped. Even if another move was far
  // better (the engine lines here are made up to say so), the coach must not say the move loses a queen.
  const fen = '3r2k1/5ppp/8/8/3q4/8/5PPP/R2Q2K1 w - - 0 1';
  const before = [{ move: 'a1a7', cp: 700, mate: null, pv: ['a1a7'] }, { move: 'd1d4', cp: 100, mate: null, pv: ['d1d4', 'd8d4'] }];
  const after = [{ move: 'd8d4', cp: -100, mate: null, pv: ['d8d4', 'a1a7'] }];
  const verdict = judgeMove(fen, 'd1d4', before, after);
  assert.equal(verdict.kind, 'weaker', verdict.text);
  assert.doesNotMatch(verdict.text, /queen/);
  assert.ok(!ids(moveFacts(fen, 'd1d4', 'w').bad).some((id) => id.startsWith('loose')), 'the queen that took a queen is not "left hanging"');
  // The same for a bishop taking a defended knight
  const trade = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6');
  const v2 = judgeMove(trade, 'b5c6', [{ move: 'b5a4', cp: 300, mate: null, pv: ['b5a4'] }], [{ move: 'd7c6', cp: 0, mate: null, pv: ['d7c6'] }]);
  assert.notEqual(v2.kind, 'hangs', v2.text);
  // A capture that does cost something: the knight takes a knight, but that uncovers the bishop on e3. The
  // coach takes the bishop with check and then takes the knight back as well.
  const uncover = 'r1b2rk1/ppp1nppp/2np1q2/2b5/3NPP2/2P1B3/PP2B1PP/RN1Q1RK1 w - - 1 11';
  const v4 = judgeMove(uncover, 'd4c6', [{ move: 'd1d2', cp: 60, mate: null, pv: ['d1d2'] }],
    [{ move: 'c5e3', cp: 330, mate: null, pv: ['c5e3', 'g1h1', 'b7c6'] }]);
  assert.equal(v4.kind, 'hangs', v4.text);
  assert.equal(v4.text, 'That move loses a bishop. It starts with me taking your bishop on e3.');
  assert.deepEqual(v4.refutation, ['c5e3', 'g1h1', 'b7c6']);
  // An engine line that stops straight after the first capture of a swap is finished off from the board
  const offered = '3q2k1/5ppp/8/8/8/8/3Q1PPP/3R2K1 b - - 0 1';      // the queen on d2 is guarded by the rook
  assert.deepEqual(shownLine(offered, ['d8d2'], 'w').line, ['d8d2', 'd1d2']);
  assert.equal(shownLine(offered, ['d8d2'], 'w').gain, 0, 'queen takes queen, rook takes back: level');
  // and a rook taking that queen really does win material, taking back or not
  assert.equal(shownLine('3r2k1/5ppp/8/8/8/8/3Q1PPP/3R2K1 b - - 0 1', ['d8d2'], 'w').gain, -4);
  // But giving a queen for a knight is still a loss, and is described as what it is
  const bad = '3r2k1/5ppp/8/8/3n4/8/5PPP/R2Q2K1 w - - 0 1';
  const v3 = judgeMove(bad, 'd1d4', [{ move: 'a1a7', cp: 100, mate: null, pv: ['a1a7'] }], [{ move: 'd8d4', cp: 600, mate: null, pv: ['d8d4'] }]);
  assert.equal(v3.kind, 'hangs');
  assert.equal(v3.text, 'That move loses a queen for a knight. It starts with me taking your queen on d4.');
  assert.equal(v3.refutationEnd, 'So I win a queen for a knight.');
});

test('rundown: what went well and what to work on, counted from the game', () => {
  const texts = (bag) => bag.map((x) => x.text).join(' | ');
  // a tidy opening: centre pawns, everything out, castled early, every chance taken
  const tidy = 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+ Nc3 Nxe4 O-O Bxc3 bxc3 d5 Bd3 O-O Qc2 Bf5 Ba3 Re8 Rae1 Qd7 Nd2 Nxd2 Qxd2 Bxd3 Qxd3 Rxe1 Rxe1 Re8'.split(' ');
  const a = gameReview(tidy, 'w', { tags: [], counts: { chances: 3, chancesTaken: 3 } });
  assert.match(texts(a.good), /punished me every time/);
  assert.match(texts(a.good), /castled on move 8/);
  assert.match(texts(a.good), /pawn in the centre/);
  assert.deepEqual(a.work, []);
  assert.equal(gameStats(tidy, 'w').out.c1, 12);
  // the queenside left at home, pieces left loose, pawns pushed from in front of the king
  const slow = 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 d6 h3 O-O Re1 a6 a4 Be6 Bxe6 fxe6 c3 Qe8 Kh2 Bb6 Kg1 Nh5 Kh2 Nf4 g3 Nh5 Kg2 Qg6'.split(' ');
  const b = gameReview(slow, 'w', { tags: [{ ply: 16, kind: 'hangs', fault: null }, { ply: 22, kind: 'weaker', fault: 'loose-e3' }, { ply: 22, kind: 'weaker', fault: 'loose-e3' }, { ply: 26, kind: 'weaker', fault: 'shelter' }], counts: { chances: 0, chancesTaken: 0 } });
  assert.match(texts(b.work), /slow to bring out your queenside pieces\. Your knight on b1 and bishop on c1 were still at home on move 12/);
  assert.match(texts(b.work), /left a piece where I could take it twice \(moves 9 and 12\)/, 'the same move tried twice counts once');
  assert.match(texts(b.work), /pawns away from your king once \(move 14\)/);
  assert.equal(b.work[0].lesson, 'checks-captures-threats');
  assert.ok(b.work.every((x) => x.lesson), 'everything to work on points at a lesson');
  // Black: no centre pawn and a king that never castled
  const odd = 'e4 a6 d4 h6 Nf3 b5 Bd3 Bb7 O-O e6 Re1 Nf6 Nbd2 Be7 c3 d6 a4 b4 cxb4 Nc6 b5 axb5 axb5 Rxa1 bxc6 Bxc6 Qc2 Kd7 Nb3 Ra8 Bd2 Qg8'.split(' ');
  const c = gameReview(odd, 'b', { tags: [], counts: {} });
  assert.match(texts(c.work), /did not get a pawn into the centre\. Pawns on e5 and d5/);
  assert.match(texts(c.work), /Your king moved on move 14, so you could not castle/);
  // a game saved before slips were recorded: nothing is claimed about loose pieces
  const old = gameReview(tidy, 'w', { tags: null, counts: {} });
  assert.doesNotMatch(texts(old.good), /single piece/);
  // too short to say anything
  assert.equal(gameReview(['e4', 'e5', 'Nf3', 'Nc6'], 'w'), null);
  // an endgame where the king comes out
  const stats = gameStats('e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 d4 exd4 Qxd4 Qxd4 Nxd4 Bd7 Be3 O-O-O Nd2 Ne7 O-O-O Ng6 Nc4 Be7 Rd2 Rhe8 Rhd1 Bf8 f3 c5 Ne2 Bc6 Rxd8+ Rxd8 Rxd8+ Kxd8 Kd2 Ke8 Kd3 Bb5 b3 Ne5+ Kc3 Nxc4 bxc4 Bc6 Nf4 Bd6 Nd5 Kd7 Kd3 f6'.split(' '), 'w');
  assert.ok(stats.endgameMoves >= 5 && stats.kingBest === 'd3', JSON.stringify([stats.endgameMoves, stats.kingBest]));
});

test('judging: a protected piece that is lost is explained by counting', () => {
  // Black has just pushed the pawn to d5. Pawn, knight and bishop attack it; only knight and queen protect it.
  const before = 'r4rk1/pppq1ppp/2np1n2/4p3/2P5/2NPPB2/P2Q1PPP/3R1RK1 b - - 0 1';
  const after = 'r4rk1/pppq1ppp/2n2n2/3pp3/2P5/2NPPB2/P2Q1PPP/3R1RK1 w - - 0 2';
  assert.deepEqual(bearingOn(after, 'd5', 'w').map((x) => x.type), ['p', 'n', 'b']);
  assert.deepEqual(bearingOn(after, 'd5', 'b').map((x) => x.type), ['n', 'q']);
  const v = judgeMove(before, 'd6d5', [{ move: 'a7a6', cp: 0, mate: null, pv: ['a7a6'] }],
    [{ move: 'c4d5', cp: 120, mate: null, pv: ['c4d5', 'c6b4', 'e3e4'] }]);
  assert.equal(v.kind, 'hangs');
  assert.equal(v.text, 'That move loses your pawn. I have three pieces attacking d5: my pawn, knight and bishop. You have only two protecting it: your knight and queen.');
  assert.deepEqual(v.refutation, ['c4d5', 'f6d5', 'c3d5', 'd7d5', 'f3d5'], 'the line shown is the taking back the player was counting on');
  assert.deepEqual(v.refutationTold, ['I take your pawn on d5 with my pawn.', 'Say you take back with your knight.', 'Then I take again with my knight.', 'Say you take back with your queen.', 'Then I take again with my bishop.']);
  assert.match(v.refutationEnd, /you run out of pieces first\. The best you can do is let the pawn go\./);
  // pieces lined up behind one another are counted: two rooks against one
  const rooks = swapStory('3r2k1/5ppp/8/3p4/8/8/3R1PPP/3R2K1 w - - 0 1', 'd5');
  assert.equal(rooks.kind, 'count');
  assert.match(rooks.text, /two pieces attacking d5: my two rooks\. You have only one protecting it: your rook\./);
  // protected, but taken by something worth less
  const cheap = swapStory('rnbqkb1r/ppp1pppp/8/3p4/3Pn3/5P2/PPP1P1PP/RNBQKBNR w KQkq - 0 1', 'e4');
  assert.equal(cheap.kind, 'cheaper');
  assert.match(cheap.text, /is protected, but I can take it with my pawn\. A pawn is worth less than a knight/);
  // nothing protects it
  assert.equal(swapStory(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'Ba6'), 'a6').kind, 'free');
  // enough defenders: no story, because nothing is lost
  assert.equal(swapStory(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'd3'), 'e4'), null);
  assert.equal(swapStory('3r2k1/5ppp/8/3p4/8/8/3R1PPP/6K1 w - - 0 1', 'd5'), null, 'one attacker, one defender, and the attacker is worth more');
  // a king cannot take back onto an attacked square, so it is not counted as if it could
  const king = swapStory('6k1/5ppp/8/8/8/3p4/3KR1PP/3R4 b - - 0 1', 'd3');
  assert.ok(king === null || king.kind !== 'count' || king.line.length === 2 * king.defenders.length + 1);
  // the same counting is used when the piece is only left loose, not lost at once
  const loose = moveFacts(before, 'd6d5', 'b').bad.find((f) => f.id === 'loose-d5');
  assert.ok(!loose, 'a pawn is not reported as a loose piece');
});

test('material: who has the extra pieces', () => {
  const start = new Chess();
  assert.deepEqual(imbalance(start, 'w'), { mine: [], theirs: [], points: 0 });
  assert.equal(materialWords(imbalance(start, 'w')), 'Material is level');
  const c = new Chess(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'Bxf7+', 'Kxf7'));
  assert.deepEqual(imbalance(c, 'w'), { mine: ['p'], theirs: ['b'], points: -2 });
  assert.equal(materialWords(imbalance(c, 'w')), 'I am 2 points ahead in material');
  assert.equal(materialWords(imbalance(c, 'b')), 'You are 2 points ahead in material');
  assert.equal(materialWords({ mine: ['b'], theirs: ['n'], points: 0 }), 'Material is level, with different pieces');
});

test('openings: positions are named, with British spelling', () => {
  const book = JSON.parse(readFileSync(new URL('../../data/openings.json', import.meta.url), 'utf8'));
  const key = (...sans) => fenAfter(...sans).split(' ').slice(0, 2).join(' ');
  assert.equal(book[key('e4', 'e5', 'Nf3', 'Nc6', 'Bc4')], 'Italian Game');
  assert.equal(book[key('e4', 'c5')], 'Sicilian Defence');
  assert.equal(book[key('d4', 'd5', 'c4')], "Queen's Gambit");
  // reached by another move order, it is still the same opening
  assert.equal(book[key('Nf3', 'Nc6', 'e4', 'e5', 'Bc4')], 'Italian Game');
  assert.ok(Object.keys(book).length > 3000);
  assert.ok(!Object.values(book).some((n) => /Defense|Center\b/.test(n)), 'no American spellings left');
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
  // a chance with nothing to take gets a quieter line than "I've just made a mistake"
  assert.notEqual(slipLine(0, 'position'), slipLine(0, 'material'));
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
