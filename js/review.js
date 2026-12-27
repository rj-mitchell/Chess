// The rundown after a game: what the player did well and what to work on.
// Everything here is counted from the moves of the game and from the warnings the coach gave during it.
// Nothing is guessed: each sentence states something that can be checked on the board.

import { Chess } from './vendor/chess.js';
import { PIECE_VALUE, PIECE_NAME, imbalance, material } from './coach.js';

const CENTRE = ['d4', 'e4', 'd5', 'e5'];
const FILES = 'abcdefgh';

const list = (parts) => (parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
const moveNo = (ply) => Math.floor(ply / 2) + 1;

function homes(me) {
  const r = me === 'w' ? '1' : '8';
  return {
    minors: { [`b${r}`]: 'n', [`g${r}`]: 'n', [`c${r}`]: 'b', [`f${r}`]: 'b' },
    rooks: [`a${r}`, `h${r}`],
  };
}

const piecePoints = (count) => count.q * 9 + count.r * 5 + count.b * 3 + count.n * 3;

/** Is this an endgame: queens off, and not much more than a rook and a piece each. */
function isEndgame(chess) {
  const m = material(chess);
  return m.w.q + m.b.q === 0 && piecePoints(m.w) <= 13 && piecePoints(m.b) <= 13;
}

function kingSquare(chess, colour) {
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === colour) return p.square;
  return null;
}

const fromCentre = (sq) => Math.max(Math.abs(FILES.indexOf(sq[0]) - 3.5), Math.abs(+sq[1] - 4.5));

function rookOnOpenFile(chess, me) {
  const board = chess.board();
  for (let f = 0; f < 8; f++) {
    let rook = false, pawn = false;
    for (let r = 0; r < 8; r++) {
      const p = board[r][f];
      if (!p || p.color !== me) continue;
      if (p.type === 'r') rook = true;
      if (p.type === 'p') pawn = true;
    }
    if (rook && !pawn) return true;
  }
  return false;
}

/**
 * Go through the game and count things.
 * `tags` are the warnings and remarks from the game: [{ ply, kind, fault }].
 */
export function gameStats(sans, me, tags = null) {
  const chess = new Chess();
  const home = homes(me);
  const atHome = { ...home.minors };          // minor pieces that have not moved yet
  const rooksHome = new Set(home.rooks);      // rooks that have not moved yet
  const s = {
    moves: 0, out: {}, lostAtHome: [], castled: null, kingMoved: null, queensOffAt: null,
    centre: [], rookFileSamples: 0, rooksUnmovedAt25: null, swapsAhead: 0, swapsBehind: 0,
    endgameMoves: 0, kingStart: null, kingBest: null, kingEnd: null,
    homeAt: {},                                // minors still at home after the player's 12th move
  };
  let pending = null;                         // a capture by the player that may turn out to be a swap
  for (let i = 0; i < sans.length; i++) {
    const mine = chess.turn() === me;
    const points = mine ? imbalance(chess, me).points : 0;
    let mv;
    try { mv = chess.move(sans[i]); } catch { break; }
    if (!mv) break;
    const n = moveNo(i);
    if (mine) {
      s.moves = n;
      if (atHome[mv.from]) { s.out[mv.from] = n; delete atHome[mv.from]; }
      if (rooksHome.has(mv.from)) rooksHome.delete(mv.from);
      if (mv.piece === 'k') {
        if (mv.flags.includes('k') || mv.flags.includes('q')) {
          s.castled ??= n;
          rooksHome.delete(home.rooks[mv.flags.includes('k') ? 1 : 0]);
        } else if (s.castled == null) s.kingMoved ??= n;
      }
      pending = mv.captured && mv.captured !== 'p' && mv.piece !== 'p' && mv.piece !== 'k'
        && PIECE_VALUE[mv.captured] === PIECE_VALUE[mv.piece] ? { to: mv.to, points } : null;
      // the opening: where the centre pawns stand after each of moves 4 to 10
      if (n >= 4 && n <= 10) s.centre.push(CENTRE.filter((sq) => { const p = chess.get(sq); return p && p.type === 'p' && p.color === me; }));
      if (n === 12) s.homeAt[n] = Object.keys(atHome);
      if (n >= 12 && rookOnOpenFile(chess, me)) s.rookFileSamples++;
      if (n === 25) s.rooksUnmovedAt25 = [...rooksHome];
      if (isEndgame(chess)) {
        const k = kingSquare(chess, me);
        s.endgameMoves++;
        s.kingStart ??= k;
        s.kingEnd = k;
        if (s.kingBest == null || fromCentre(k) < fromCentre(s.kingBest)) s.kingBest = k;
      }
    } else {
      if (atHome[mv.to]) { s.lostAtHome.push(mv.to); delete atHome[mv.to]; }
      if (rooksHome.has(mv.to)) rooksHome.delete(mv.to);
      if (pending && mv.captured && mv.to === pending.to) {
        if (pending.points >= 3) s.swapsAhead++;
        if (pending.points <= -3) s.swapsBehind++;
      }
      pending = null;
    }
    if (s.queensOffAt == null) { const m = material(chess); if (m.w.q + m.b.q === 0) s.queensOffAt = n; }
  }
  s.stillHome = Object.keys(atHome);
  // warnings, counted once for each move of the game however many times it was tried
  s.tagged = tags != null;
  const seen = new Set();
  s.kinds = {}; s.faults = {};
  for (const t of tags || []) {
    const key = `${t.ply}:${t.kind}:${t.fault || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    (s.kinds[t.kind] ||= []).push(moveNo(t.ply));
    if (t.fault) (s.faults[t.fault.replace(/-[a-h][1-8]$/, '')] ||= []).push(moveNo(t.ply));
  }
  return s;
}

const SIDE = { b: 'queenside', c: 'queenside', f: 'kingside', g: 'kingside' };
const nameAt = (sq, kinds) => `${PIECE_NAME[kinds[sq]]} on ${sq}`;

/**
 * The rundown itself: { good: [{ text, lesson }], work: [{ text, lesson }] }, the most important first.
 * `counts` are the game's running totals (chances, chancesTaken ...). Returns null for a game too short to judge.
 */
export function gameReview(sans, me, { tags = null, counts = {} } = {}) {
  const s = gameStats(sans, me, tags);
  if (s.moves < 8) return null;
  const home = homes(me);
  const good = [], work = [];
  const say = (bag, weight, text, lesson = null) => bag.push({ weight, text, lesson });
  const count = (...ids) => [...new Set(ids.flatMap((id) => s.faults[id] || []))].sort((a, b) => a - b);
  const onMoves = (nums) => (nums.length === 1 ? `move ${nums[0]}` : `moves ${list(nums.slice(0, 4).map(String))}`);

  // ---- the centre
  const samples = s.centre.length;
  if (samples >= 4) {
    const two = s.centre.filter((c) => c.length >= 2).length, some = s.centre.filter((c) => c.length >= 1).length;
    const want = me === 'w' ? 'e4 and d4' : 'e5 and d5';
    if (two * 2 >= samples) say(good, 6, 'You took the centre with two pawns and kept them there.');
    else if (some * 3 >= samples * 2) say(good, 5, 'You kept a pawn in the centre all through the opening.');
    else if (some * 3 <= samples) say(work, 6, `You did not get a pawn into the centre. Pawns on ${want} give your pieces room to move.`, 'opening-principles');
  }

  // ---- bringing the pieces out
  const outBy = Object.values(s.out);
  const allOut = outBy.length === 4 && !s.stillHome.length;
  // Move 12 is late enough to be fair: in plenty of good openings two pieces are still at home on move 10.
  const late = s.homeAt[12], lateMove = 12;
  if (allOut && Math.max(...outBy) <= 10) say(good, 6, `All four of your knights and bishops were out by move ${Math.max(...outBy)}.`);
  else if (late && late.length) {
    const sides = new Set(late.map((sq) => SIDE[sq[0]]));
    const names = list(late.map((sq) => nameAt(sq, home.minors)));
    const were = late.length === 1 ? 'was' : 'were';
    if (late.length >= 2 && sides.size === 1) {
      say(work, 7, `You were slow to bring out your ${[...sides][0]} pieces. Your ${names} ${were} still at home on move ${lateMove}.`, 'opening-principles');
    } else if (late.length >= 2) {
      say(work, 7, `You were slow to bring your pieces out. Your ${names} ${were} still at home on move ${lateMove}.`, 'opening-principles');
    } else {
      const sq = late[0];
      const when = s.out[sq] ? `did not move until move ${s.out[sq]}` : 'never moved';
      say(work, 4, `Your ${nameAt(sq, home.minors)} ${when}. Every piece left at home is one fewer in the fight.`, 'piece-activity');
    }
  }

  // ---- the king
  if (s.castled != null && s.castled <= 10) say(good, 5, `You castled on move ${s.castled}, so your king was safe early.`);
  else if (s.castled != null && s.castled >= 15) say(work, 4, `You did not castle until move ${s.castled}. Castling early keeps your king out of trouble.`, 'king-safety');
  else if (s.castled == null && s.moves >= 15 && (s.queensOffAt == null || s.queensOffAt > 12)) {
    say(work, 6, s.kingMoved != null && s.kingMoved <= 15
      ? `Your king moved on move ${s.kingMoved}, so you could not castle. It had to stay in the middle.`
      : 'You never castled. A king left in the middle is easier to attack.', 'king-safety');
  }
  const shelter = count('shelter', 'f-pawn');
  if (shelter.length) say(work, 5, `You moved pawns away from your king ${times(shelter.length)} (${onMoves(shelter)}). They are the wall that keeps it safe.`, 'king-safety');

  // ---- time in the opening
  const wasted = count('twice', 'flank-pawn', 'early-queen', 'backwards').filter((n) => n <= 14);
  if (wasted.length >= 2) say(work, 5, `In the opening, ${wasted.length} of your moves did not bring a new piece out (${onMoves(wasted)}).`, 'opening-principles');
  const rim = count('rim');
  if (rim.length >= 2) say(work, 3, `Your knights went to the edge of the board ${times(rim.length)}. They do more in the middle.`, 'piece-activity');

  // ---- pieces left to be taken, and chances
  if (s.tagged) {
    const hung = [...new Set([...(s.kinds.hangs || []), ...count('loose')])].sort((a, b) => a - b);
    if (hung.length >= 2) say(work, 9, `You left a piece where I could take it ${times(hung.length)} (${onMoves(hung)}). Before each move, ask what I can take.`, 'checks-captures-threats');
    else if (hung.length === 1) say(work, 5, `On move ${hung[0]} you left a piece where I could take it. Before each move, ask what I can take.`, 'checks-captures-threats');
    else if (s.moves >= 20) say(good, 8, 'You did not leave a single piece where I could take it for free.');
    const mated = s.kinds.mated || [];
    if (mated.length) say(work, 8, `You walked into a checkmate ${times(mated.length)} (${onMoves(mated)}). Look at my checks before you move.`, 'checks-captures-threats');
    const missed = [...new Set([...(s.kinds['missed-win'] || []), ...(s.kinds['missed-mate'] || [])])].sort((a, b) => a - b);
    if (missed.length >= 2) say(work, 6, `You missed a chance to win something ${times(missed.length)} (${onMoves(missed)}). Look at every capture and every check.`, 'checks-captures-threats');
  }
  const chances = counts.chances || 0, taken = counts.chancesTaken || 0;
  if (chances >= 2 && taken === chances) say(good, 7, `I slipped ${times(chances)} and you punished me every time.`);
  else if (chances >= 2 && taken * 2 >= chances) say(good, 4, `I slipped ${times(chances)} and you punished ${taken} of them.`);
  else if (chances >= 2) say(work, 6, `I slipped ${times(chances)} and you only punished ${taken === 0 ? 'none' : taken} of them. When I say I have slipped, look at every capture and check.`, 'checks-captures-threats');

  // ---- rooks
  if (s.rookFileSamples >= 4) say(good, 4, 'You got a rook onto an open file, where it can get into my position.');
  else if (s.rooksUnmovedAt25 && s.rooksUnmovedAt25.length) {
    const sq = s.rooksUnmovedAt25;
    say(work, 4, `Your ${sq.length === 2 ? 'rooks' : `rook on ${sq[0]}`} had not moved by move 25. Rooks need open files to do any work.`, 'open-files');
  }

  // ---- swapping
  if (s.swapsAhead >= 2) say(good, 5, 'When you were ahead you swapped pieces off. That is the right way to make an extra piece count.');
  if (s.swapsBehind >= 2) say(work, 5, `You swapped pieces ${times(s.swapsBehind)} while you were behind. That helps the side that is ahead.`, 'when-to-trade');

  // ---- the endgame
  if (s.endgameMoves >= 8 && s.kingStart) {
    const backRanks = me === 'w' ? ['1', '2'] : ['8', '7'];
    if (fromCentre(s.kingBest) <= 1.5 && fromCentre(s.kingStart) > 1.5) say(good, 5, `In the endgame your king came out to ${s.kingBest} to help.`);
    else if (backRanks.includes(s.kingBest[1]) && backRanks.includes(s.kingEnd[1])) say(work, 5, 'In the endgame your king stayed at the back. With the queens off, the king is a fighting piece.', 'king-in-the-endgame');
  }

  const top = (bag) => bag.sort((a, b) => b.weight - a.weight).slice(0, 3).map(({ text, lesson }) => ({ text, lesson }));
  return { good: top(good), work: top(work) };
}
