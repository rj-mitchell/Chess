// The coach's judgement: how good a move was, what a line wins, which move the coach plays,
// and when it deliberately slips. Pure logic: no screen and no engine in here, so it can be unit tested.
// Engine lines look like { move: 'e2e4', cp: 23 | null, mate: 3 | null, pv: ['e2e4', ...] },
// always scored for the side to move in the position that was analysed.
import { Chess } from './vendor/chess.js';

export const LEVELS = {
  gentle: { key: 'gentle', name: 'Gentle', blurb: 'Slips up often. A good first opponent.', spread: 70, gap: 3, chance: 0.6, loss: [150, 900] },
  steady: { key: 'steady', name: 'Steady', blurb: 'Plays well, and slips up now and then.', spread: 35, gap: 4, chance: 0.5, loss: [130, 600] },
  tough: { key: 'tough', name: 'Tough', blurb: 'Rarely slips. You have to earn it.', spread: 15, gap: 9, chance: 0.2, loss: [90, 320] },
};

export const JUDGE_DEPTH = 12;   // depth for judging moves and for the coach's normal play
export const WIDE_DEPTH = 8;     // shallower look at every move, used only to choose a slip
export const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PIECE_NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

// ------------------------------------------------------------ scores
/** One comparable number for an engine line: centipawns, with mates far outside. */
export function scoreValue(line) {
  if (line.mate != null) return line.mate > 0 ? 100000 - line.mate * 100 : -100000 - line.mate * 100;
  return line.cp;
}

/** Winning chances in percent (0 to 100) for the side to move: the curve Lichess uses. */
export function winPercent(line) {
  if (line.mate != null) return line.mate > 0 ? 100 : 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * line.cp)) - 1);
}

/** Words for the advantage bar. share is the player's winning chances, 0 to 100. */
export function advantageWords(share) {
  const side = share >= 50 ? 'You are' : 'I am';
  const d = Math.abs(share - 50);
  if (d < 6) return 'Level game';
  if (d < 16) return `${side} a little better`;
  if (d < 32) return `${side} clearly better`;
  return `${side} winning`;
}

// ------------------------------------------------------------ material
export function material(chess) {
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0, k: 0 } };
  for (const row of chess.board()) for (const p of row) if (p) count[p.color][p.type]++;
  return count;
}

function points(side) { return Object.entries(side).reduce((n, [t, c]) => n + PIECE_VALUE[t] * c, 0); }

function toMove(uci) { return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }; }

/** Play a move given as 'e2e4' on a chess.js board. Returns the move, or null if it is not legal. */
export function playUci(chess, uci) {
  try { return chess.move(toMove(uci)); } catch { return null; }
}

/**
 * Follow an engine line and see what it wins.
 * It is followed until the captures stop: once something has been taken, the first calm move (no capture,
 * no check, not a reply to a check) ends it. So a swap is counted once it has finished, and captures that
 * come later for other reasons are left out.
 * `side` is the colour whose gain we report. Returns
 * { gain, lost: {type: n} pieces `side` loses, won: {type: n} pieces the other side loses, queened, sans, plies, mate }.
 */
export function lineOutcome(fen, pv, side, maxPlies = 8) {
  const chess = new Chess(fen);
  const other = side === 'w' ? 'b' : 'w';
  const before = material(chess);
  let after = before, plies = 0;
  const sans = [];
  let mate = false;
  let lastCapture = null;
  for (let i = 0; i < pv.length && i < maxPlies + 4; i++) {
    const answeringCheck = chess.inCheck();
    const mv = playUci(chess, pv[i]);
    if (!mv) break;
    // past the limit, only follow a swap that is still going on the same square
    if (i >= maxPlies && !(mv.captured && mv.to === lastCapture)) break;
    if (plies && !mv.captured && !mv.promotion && !answeringCheck && !chess.inCheck()) break;
    lastCapture = mv.captured ? mv.to : null;
    sans.push(mv.san);
    if (mv.captured || mv.promotion || chess.isCheckmate()) { after = material(chess); plies = sans.length; }
    if (chess.isCheckmate()) { mate = true; break; }
  }
  const lost = {}, won = {};
  let queened = null;
  for (const t of ['q', 'r', 'b', 'n', 'p']) {
    const mine = before[side][t] - after[side][t];
    const theirs = before[other][t] - after[other][t];
    if (mine > 0) lost[t] = mine;
    if (theirs > 0) won[t] = theirs;
    if (t !== 'p' && mine < 0) queened = side;       // a new piece appeared: a pawn promoted
    if (t !== 'p' && theirs < 0) queened = queened || other;
  }
  const gain = (points(after[side]) - points(after[other])) - (points(before[side]) - points(before[other]));
  return { gain, lost, won, queened, sans: sans.slice(0, Math.max(plies, 1)), plies, mate };
}

function listPieces(bag) {
  const words = [];
  for (const t of ['q', 'r', 'b', 'n', 'p']) {
    const n = bag[t] || 0;
    if (n === 1) words.push(`a ${PIECE_NAME[t]}`);
    else if (n === 2) words.push(`two ${PIECE_NAME[t]}s`);
    else if (n > 2) words.push(`${n} ${PIECE_NAME[t]}s`);
  }
  if (words.length <= 1) return words[0] || '';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** "a knight", "a rook for a bishop", or "material" when it is too tangled to say simply. */
export function describeSwing(given, taken) {
  const g = { ...given }, t = { ...taken };
  for (const k of Object.keys(g)) {             // cancel like for like: a knight for a knight is no loss
    const same = Math.min(g[k] || 0, t[k] || 0);
    if (same) { g[k] -= same; t[k] -= same; }
  }
  const a = listPieces(g), b = listPieces(t);
  const count = (bag) => Object.values(bag).reduce((n, c) => n + c, 0);
  if (!a) return 'material';
  if (!b) return a;
  if (count(g) > 2 || count(t) > 2) return 'material';
  return `${a} for ${b}`;
}

// ------------------------------------------------------------ judging the player's move
/**
 * Judge a move the player has made.
 * @param fen     position before the move
 * @param uci     the move played
 * @param before  engine lines for `fen` (player to move), best first
 * @param after   engine lines for the position after the move (coach to move), best first.
 *                Pass [] if the move ended the game.
 * @param ended   how the move ended the game in a draw, if it did: 'stalemate', 'repetition', 'material' or 'fifty'
 * Returns { grade: 'ok' | 'inaccuracy' | 'slip' | 'mistake' | 'blunder', drop, kind, bestUci, bestSan, text, share,
 *           refutation: the coach's punishing line (from the position after the move),
 *           better: the line the player should have played (from the position before it),
 *           betterWhy: a few words on what that line does, when there is something simple to say }
 * 'slip' is a move that does little harm by itself but passes up an obvious better one: a checkmate in one or
 * two, or material that could simply be taken. The coach stops for slips, mistakes and blunders.
 */
export function judgeMove(fen, uci, before, after, ended = null) {
  const chess = new Chess(fen);
  const me = chess.turn();
  const best = before[0];
  const bestSan = sanOf(fen, best.move);
  const result = { grade: 'ok', drop: 0, kind: null, bestUci: best.move, bestSan, refutation: [], better: [], betterWhy: '', text: '', share: null };
  const played = playUci(chess, uci);
  if (!played) return result;
  if (chess.isCheckmate()) { result.share = 100; return result; }
  if (!after.length || ended) {                                // the move ended the game in a draw
    result.share = 50;
    const thrown = winPercent(best) - 50;
    if (thrown < 15) return result;
    result.drop = thrown;
    result.grade = 'blunder';
    result.kind = 'draw';
    result.better = best.pv.slice(0, 1);
    result.betterWhy = 'It keeps the game going, and you were winning.';
    result.text = ended === 'stalemate'
      ? 'That is stalemate. I am not in check and I have no legal move, so the game is a draw. You were winning.'
      : ended === 'repetition' ? 'That repeats the position for the third time, so the game is a draw. You were winning.'
      : 'That makes the game a draw. You were winning.';
    return result;
  }
  const reply = after[0];
  const wpBest = winPercent(best);
  const wpNow = 100 - winPercent(reply);
  result.share = wpNow;
  const drop = uci === best.move ? 0 : Math.max(0, wpBest - wpNow);
  result.drop = drop;
  const afterFen = chess.fen();
  const punish = lineOutcome(afterFen, reply.pv, me);          // what the coach's best reply does to the player
  const missed = lineOutcome(fen, best.pv, me);                // what the player's best move would have done

  // An obvious better move: a quick checkmate, or material that could simply be taken. These are worth
  // stopping for even when the move played does little harm, because spotting them is the habit to build.
  let obvious = false;
  if (uci !== best.move) {
    const stillMating = reply.mate != null && reply.mate < 0;   // the move played forces checkmate anyway
    const got = (played.captured ? PIECE_VALUE[played.captured] : 0)
      + (played.promotion ? PIECE_VALUE[played.promotion] - 1 : 0) + punish.gain;
    const spare = missed.gain - got;                            // material the best move wins and this one does not
    const gap = scoreValue(best) + scoreValue(reply);           // how much better the engine thinks the best move is
    if (best.mate === 1 || (best.mate === 2 && !(stillMating && -reply.mate <= 3))) obvious = true;
    else if (!stillMating && missed.plies >= 1 && missed.plies <= 3) {
      if (wpNow >= 90) obvious = spare >= 3 && gap >= 200;      // far ahead already: only for a whole piece
      else obvious = gap >= 100 && (spare >= 2 || (spare >= 1 && drop >= 5));
    }
  }
  // Otherwise do not nag when the game is still clearly won, or was already lost.
  const stillWinning = wpNow >= 80;
  const alreadyLost = wpBest <= 12;
  if (!obvious && (drop < 7 || stillWinning || alreadyLost)) return result;
  result.grade = drop >= 15 ? 'blunder' : drop >= 10 ? 'mistake' : obvious ? 'slip' : 'inaccuracy';
  result.refutation = reply.pv.slice(0, Math.max(punish.plies, 1));
  // Show the whole line only when it wins something by the end; otherwise the one move is the point.
  const winsSomething = missed.mate || missed.gain >= 1 || missed.queened === me;
  result.better = best.pv.slice(0, winsSomething ? Math.max(missed.plies, 1) : 1);
  const first = new Chess(afterFen);
  const r1 = playUci(first, reply.pv[0]);

  if (reply.mate != null && reply.mate > 0) {
    result.kind = 'mated';
    result.text = reply.mate === 1 ? 'That lets me checkmate you on my next move.' : `That lets me force checkmate in ${reply.mate} moves.`;
  } else if (best.mate != null && best.mate > 0) {
    result.kind = 'missed-mate';
    result.text = best.mate === 1 ? 'You missed a checkmate in one move.' : `You missed a forced checkmate in ${best.mate} moves.`;
    result.betterWhy = best.mate === 1 ? 'It is checkmate.' : 'It forces checkmate.';
  } else if (punish.queened && punish.queened !== me) {
    result.kind = 'hangs';
    result.text = 'That lets me get a pawn through to make a new queen.';
  } else if (punish.gain <= -1 && !(missed.gain >= 2 && missed.gain > -punish.gain)) {
    result.kind = 'hangs';
    const taken = r1?.captured;
    if (taken && Math.abs(-punish.gain - PIECE_VALUE[taken]) <= 1) {
      // the simple case: the first capture is the whole story
      result.text = `That move loses your ${PIECE_NAME[taken]}. I can take it on ${r1.to}.`;
    } else {
      const what = describeSwing(punish.lost, punish.won);
      const how = taken ? ` It starts with me taking your ${PIECE_NAME[taken]} on ${r1.to}.` : r1 && first.inCheck() ? ' It starts with a check.' : '';
      result.text = `That move loses ${what}.${how}`;
    }
  } else if (missed.gain >= 1 || (missed.queened === me)) {
    result.kind = 'missed-win';
    const what = missed.queened === me && missed.gain >= 8 ? 'a new queen' : describeSwing(missed.won, missed.lost);
    result.text = what === 'material' ? 'You missed a chance to win material.' : `You missed a chance to win ${what}.`;
    result.betterWhy = `It wins ${what}.`;
  } else {
    result.kind = 'weaker';
    // Nothing concrete to point at. Stop the game for a serious one, or for a mistake when one move stood out
    // from all the others; otherwise mention it and move on.
    const second = before[1];
    const standsOut = !second || wpBest - winPercent(second) >= 6;
    if (result.grade === 'mistake' && standsOut) {
      result.text = 'There was one move here that was clearly better than the rest.';
    } else if (result.grade === 'mistake') {
      result.grade = 'inaccuracy';
      result.text = `That is playable, but ${bestSan} was stronger.`;
    } else {
      result.text = result.grade === 'inaccuracy'
        ? `That is fine, but ${bestSan} was a little better.`
        : 'That move gives me a much better position. There was something stronger.';
    }
  }
  return result;
}

export function sanOf(fen, uci) {
  const c = new Chess(fen);
  return playUci(c, uci)?.san || uci;
}

// ------------------------------------------------------------ chances for the player
/**
 * Has the coach's last move handed the player a chance?
 * @param lines       engine lines for the position now (player to move)
 * @param shareBefore the player's winning chances before the coach moved
 * @param needed      how far those chances must have risen to count (higher when the coach played its best move,
 *                    because then a rise is more likely to be the engine changing its mind than a real slip)
 * Returns null, or { rise, kind: 'mate' | 'material' | 'position', what, mateIn, bestUci }
 */
export function findChance(fen, lines, shareBefore, needed = 10) {
  if (!lines.length || shareBefore == null) return null;
  const best = lines[0];
  const now = winPercent(best);
  const rise = now - shareBefore;
  if (rise < needed || shareBefore >= 88) return null;
  const me = new Chess(fen).turn();
  const out = lineOutcome(fen, best.pv, me);
  if (best.mate != null && best.mate > 0) return { rise, kind: 'mate', mateIn: best.mate, what: 'checkmate', bestUci: best.move };
  if (out.queened === me && out.gain >= 8) return { rise, kind: 'material', what: 'a new queen', bestUci: best.move };
  if (out.gain >= 1) return { rise, kind: 'material', what: describeSwing(out.won, out.lost), bestUci: best.move };
  return { rise, kind: 'position', what: 'a much better position', bestUci: best.move };
}

// ------------------------------------------------------------ the coach's own move
/**
 * The coach's normal move: one of the best few, so that games differ.
 * @param lines  engine lines for the position (coach to move), best first
 */
export function pickReply(lines, level, { ply = 99, random = Math.random, strict = false } = {}) {
  const best = lines[0];
  if (strict || best.mate != null) return best.move;
  const spread = Math.max(level.spread, ply < 12 ? 30 : 0);
  const pool = lines.filter((l) => l.mate == null && best.cp - l.cp <= spread);
  if (pool.length <= 1) return best.move;
  const weights = pool.map((l) => spread + 15 - (best.cp - l.cp));
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) { r -= weights[i]; if (r <= 0) return pool[i].move; }
  return best.move;
}

/**
 * Is it time for the coach to slip?  It never slips in the first few moves, when it is already
 * clearly worse, or straight after its last slip. It slips more readily when it is well ahead.
 * @param cp  the coach's own evaluation of the position, in centipawns (null if there is a mate about)
 */
export function slipDue({ ply, sinceSlip, cp }, level, random = Math.random) {
  if (cp == null || ply < 10 || sinceSlip < level.gap || cp < -120) return false;
  const chance = cp >= 250 ? Math.min(0.9, level.chance * 2) : level.chance;
  return random() < chance;
}

/**
 * Choose a slip: a move that loses about the right amount, and that the player can punish
 * with a capture or a check (so it is findable). Returns a move, or null if there is no suitable one.
 * @param wide  engine lines for many moves in the position, best first
 */
export function pickSlip(fen, wide, level, random = Math.random) {
  if (!wide.length || wide[0].mate != null) return null;
  const best = wide[0].cp;
  const [lo, hi] = level.loss;
  const pool = [];
  for (const l of wide.slice(1)) {
    if (l.mate != null) continue;
    const loss = best - l.cp;
    if (loss < lo || loss > hi || l.pv.length < 2) continue;
    const c = new Chess(fen);
    if (!playUci(c, l.pv[0])) continue;
    const punish = playUci(c, l.pv[1]);
    if (!punish) continue;
    if (punish.captured || c.inCheck() || punish.promotion) pool.push(l);
  }
  if (!pool.length) return null;
  return pool[Math.floor(random() * pool.length)].move;
}

// ------------------------------------------------------------ things the coach says
const SLIP_LINES = [
  "I've just made a mistake. Can you see how to punish it?",
  "Oops. That move of mine was not good. What can you do about it?",
  "There's something you can exploit here. Look carefully.",
  "I've left you a chance. Look at your checks and captures.",
];
const FOUND_LINES = ['You found it. Well spotted.', 'Yes. That is the way to punish it.', 'Exactly right.'];

export function slipLine(n) { return SLIP_LINES[n % SLIP_LINES.length]; }
export function foundLine(n) { return FOUND_LINES[n % FOUND_LINES.length]; }

/** What the first hint says about a chance, without giving the move away. */
export function chanceHint(chance) {
  if (chance.kind === 'mate') return chance.mateIn === 1 ? 'There is a checkmate in one move.' : `There is a forced checkmate in ${chance.mateIn} moves.`;
  if (chance.kind === 'material') return chance.what === 'material' ? 'You can win material.' : `You can win ${chance.what}.`;
  return 'There is a move that makes your position much better.';
}

/** A nudge after a move has been taken back. */
export function retryNudge(kind) {
  if (kind === 'mated') return 'Have another look. Before you move, ask what checks I would have.';
  if (kind === 'hangs') return 'Have another look. Before you move, ask what I could take.';
  if (kind === 'missed-mate') return 'Have another look. There is a checkmate here. Start with your checks.';
  if (kind === 'draw') return 'Have another look. Make sure I still have a move I can play.';
  if (kind === 'missed-win') return 'Have another look. There is something to win. Look at your checks and captures.';
  return 'Have another look. There is a stronger move here.';
}

/** A small repeatable random number source, so a game can be replayed in tests. */
export function seeded(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
