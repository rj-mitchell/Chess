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
 * With `startBy`, a line counts only if something is won in its first `startBy` moves; a capture that turns up
 * later in an engine line is too far off to show a young player as "what happens next".
 * `side` is the colour whose gain we report. Returns
 * { gain, lost: {type: n} pieces `side` loses, won: {type: n} pieces the other side loses, queened, sans, plies, mate }.
 */
export function lineOutcome(fen, pv, side, opts = {}) {
  const { maxPlies = 8, startBy = Infinity } = typeof opts === 'number' ? { maxPlies: opts } : opts;
  const chess = new Chess(fen);
  const other = side === 'w' ? 'b' : 'w';
  const before = material(chess);
  let after = before, plies = 0;
  const sans = [];
  let mate = false;
  let lastCapture = null;
  for (let i = 0; i < pv.length && i < maxPlies + 4; i++) {
    if (!plies && i >= startBy) break;                // nothing won early on: not a simple line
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

/** The horizon for anything the coach explains: something must be won within three moves of the line. */
export const SHORT = { maxPlies: 5, startBy: 3 };

/** The start of a line up to the end of its first swap: the moves before the first capture, then captures on that one square. */
function firstSwap(fen, pv) {
  const chess = new Chess(fen);
  let square = null, n = 0;
  for (const uci of pv) {
    const mv = playUci(chess, uci);
    if (!mv) break;
    if (square == null) {
      n++;
      if (mv.captured || mv.promotion) square = mv.to;
      if (chess.isCheckmate()) break;
    } else if (mv.captured && mv.to === square) n++;
    else break;
  }
  return pv.slice(0, n);
}

/**
 * An engine line sometimes stops in the middle of a swap, straight after a capture. Left like that it reads as
 * a piece lost for nothing, so carry the swap on from the board: each side takes back on that square with its
 * cheapest piece, for as long as taking back does not simply lose that piece too.
 */
export function finishSwap(fen, pv) {
  const chess = new Chess(fen);
  let last = null;
  for (const uci of pv) { last = playUci(chess, uci); if (!last) return pv; }
  if (!last || !last.captured || pv.length > 4) return pv;
  const sq = last.to, out = [...pv];
  const cost = (m) => (m.piece === 'k' ? 100 : PIECE_VALUE[m.piece]);
  let onSquare = last.piece;
  for (let i = 0; i < 4; i++) {
    const caps = chess.moves({ verbose: true }).filter((m) => m.to === sq && m.captured && (!m.promotion || m.promotion === 'q'));
    if (!caps.length) break;
    const m = caps.sort((a, b) => cost(a) - cost(b))[0];
    const probe = new Chess(chess.fen());
    probe.move(m);
    const takenAgain = probe.moves({ verbose: true }).some((r) => r.to === sq && r.captured);
    if (takenAgain && cost(m) > PIECE_VALUE[onSquare]) break;   // taking back would lose more than it wins
    chess.move(m);
    out.push(m.from + m.to + (m.promotion || ''));
    onSquare = m.piece;
  }
  return out;
}

/**
 * The shortest honest version of an engine line for showing: what it wins within a few moves, cut back to
 * the first swap when that already tells the whole story (engine lines like to tack unrelated trades on the end).
 * Returns the outcome (see lineOutcome) with `line`, the moves to show, and `simple`, true when it is one swap.
 */
export function shownLine(fen, pv0, side) {
  const pv = finishSwap(fen, pv0);
  const full = lineOutcome(fen, pv, side, SHORT);
  const line = pv.slice(0, Math.max(full.plies, 1));
  if (!full.plies || full.mate) return { ...full, line, simple: full.plies <= 1 };
  const swap = firstSwap(fen, line);
  if (swap.length === line.length) return { ...full, line, simple: true };
  // Stop at the end of the swap when it already wins something for the side that started the line and what
  // follows only adds to it: the rest is the engine's guess at the other side's best try, not part of the point.
  const cut = lineOutcome(fen, swap, side, SHORT);
  const sign = new Chess(fen).turn() === side ? 1 : -1;
  const enough = sign * cut.gain >= 1 && sign * full.gain >= sign * cut.gain && !cut.queened === !full.queened;
  return enough ? { ...cut, line: swap, simple: true } : { ...full, line, simple: false };
}

/** "So I win a knight." or, when both sides lost pieces on the way, "So I come out a knight ahead." */
function endWords(who, given, taken) {
  const what = describeSwing(given, taken);
  const traded = Object.keys(taken).length > 0;
  return traded && what !== 'material' && !what.includes(' for ') ? `So ${who} come out ${what} ahead.` : `So ${who} win ${what}.`;
}

/**
 * Who has more pieces. Returns { mine: ['n', 'p'], theirs: ['b'], points } where `mine` are the pieces `side`
 * has over and above the other side, `theirs` the other way round, and points is the balance for `side`.
 */
export function imbalance(chess, side) {
  const count = material(chess);
  const other = side === 'w' ? 'b' : 'w';
  const mine = [], theirs = [];
  for (const t of ['q', 'r', 'b', 'n', 'p']) {
    const d = count[side][t] - count[other][t];
    for (let i = 0; i < Math.abs(d); i++) (d > 0 ? mine : theirs).push(t);
  }
  return { mine, theirs, points: points(count[side]) - points(count[other]) };
}

/** Words for the material balance, for screen readers and tests. */
export function materialWords({ mine, theirs, points: p }) {
  if (!mine.length && !theirs.length) return 'Material is level';
  if (p === 0) return 'Material is level, with different pieces';
  return p > 0 ? `You are ${p} ${p === 1 ? 'point' : 'points'} ahead in material` : `I am ${-p} ${p === -1 ? 'point' : 'points'} ahead in material`;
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

// ------------------------------------------------------------ telling a line in words
/**
 * Say what happens in a line, one sentence for each move, in the coach's voice.
 * `me` is the player's colour: the player's moves are "You ...", the coach's are "I ...".
 * The side that starts the line is making something happen; the other side's moves are only the likely
 * replies, so they are introduced with "Say ...".
 */
export function tellLine(fen, ucis, me) {
  const chess = new Chess(fen);
  const starter = chess.turn();
  const out = [];
  let lastTo = null;
  for (let i = 0; i < ucis.length; i++) {
    const mover = chess.turn();
    const who = mover === me ? 'you' : 'I';
    const own = mover === me ? 'your' : 'my';
    const their = mover === me ? 'my' : 'your';
    const wasInCheck = chess.inCheck();
    const mv = playUci(chess, ucis[i]);
    if (!mv) break;
    const piece = PIECE_NAME[mv.piece];
    const takesBack = mv.captured && mv.to === lastTo;
    let what;
    if (mv.promotion) what = `${who} push ${own} pawn to ${mv.to}${mv.captured ? `, taking ${their} ${PIECE_NAME[mv.captured]},` : ''} and make a new ${PIECE_NAME[mv.promotion]}`;
    else if (takesBack) what = `${who} take back with ${own} ${piece}`;
    else if (mv.captured) what = `${who} take ${their} ${PIECE_NAME[mv.captured]} on ${mv.to} with ${own} ${piece}`;
    else if (mv.san.startsWith('O-O')) what = `${who} castle`;
    else what = `${who} move ${own} ${piece} to ${mv.to}`;

    // what the piece that has just moved is about to take, if the line shows it taking something next
    let aims = '';
    const next = ucis[i + 2];
    if (mover === starter && next && next.slice(0, 2) === mv.to) {
      const target = chess.get(next.slice(2, 4));
      const attacked = target && target.color !== mover && chess.attackers(next.slice(2, 4), mover).includes(mv.to);
      if (attacked) aims = PIECE_NAME[target.type];
    }
    let tail = '';
    if (chess.isCheckmate()) tail = '. That is checkmate';
    else if (chess.inCheck()) tail = aims ? `. It is check, and ${own} ${piece} attacks ${their} ${aims} as well` : ', with check';
    else if (aims) tail = `. It attacks ${their} ${aims}`;

    let lead;
    if (i === 0) lead = '';
    else if (mover === starter) lead = 'Then ';
    else if (takesBack) lead = '';
    else if (wasInCheck) lead = `${who === 'I' ? 'I' : 'You'} must get out of check. Say `;
    else lead = 'Say ';
    const sentence = `${lead}${what}${tail}.`;
    out.push(sentence.replace(/^./, (c) => c.toUpperCase()));
    lastTo = mv.captured ? mv.to : null;
  }
  return out;
}

// ------------------------------------------------------------ counting attackers and defenders
const NUMBER = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
const cost = (type) => (type === 'k' ? 100 : PIECE_VALUE[type]);

/**
 * The pieces of one colour that bear on a square, cheapest first. A piece lined up behind another counts too:
 * a rook behind a rook, or a bishop behind a pawn that attacks the square.
 */
export function bearingOn(fen, sq, colour) {
  const chess = new Chess(fen);
  const found = [];
  for (let pass = 0; pass < 6; pass++) {
    const fresh = chess.attackers(sq, colour).filter((a) => !found.some((f) => f.square === a));
    if (!fresh.length) break;
    for (const a of fresh) {
      const type = chess.get(a).type;
      found.push({ square: a, type });
      if (type !== 'k') chess.remove(a);        // look through it at whatever stands behind
    }
  }
  return found.sort((a, b) => cost(a.type) - cost(b.type));
}

/** "pawn, knight and bishop", or "two rooks and queen" */
function namePieces(types) {
  const groups = [];
  for (const t of types) { const g = groups.find((x) => x.t === t); if (g) g.n++; else groups.push({ t, n: 1 }); }
  const parts = groups.map((g) => (g.n === 1 ? PIECE_NAME[g.t] : `${NUMBER[g.n]} ${PIECE_NAME[g.t]}s`));
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/**
 * Why the player's piece on `sq` is lost even though it is protected, with the side to move doing the taking.
 * Either more pieces attack it than protect it, or it can be taken by something worth less. Returns null when
 * neither is the story, or
 *   { kind: 'count' | 'cheaper' | 'free', text, line, told, end, attackers, defenders }
 * where `line` is the taking and taking back on that square and `told` says each move of it in words.
 */
export function swapStory(fen, sq) {
  const chess = new Chess(fen);
  const coach = chess.turn(), player = coach === 'w' ? 'b' : 'w';
  const victim = chess.get(sq);
  if (!victim || victim.color !== player || victim.type === 'k') return null;
  const attackers = bearingOn(fen, sq, coach), defenders = bearingOn(fen, sq, player);
  if (!attackers.length) return null;
  const name = PIECE_NAME[victim.type];
  if (!defenders.length) return { kind: 'free', text: `Your ${name} on ${sq} is attacked and nothing protects it.`, line: [], told: [], end: '', attackers, defenders };

  // play the captures out, each side taking with its cheapest piece for as long as it legally can
  const line = [], movers = [], won = [];
  for (let i = 0; i < 12; i++) {
    const caps = chess.moves({ verbose: true }).filter((m) => m.to === sq && m.captured && (!m.promotion || m.promotion === 'q'));
    if (!caps.length) break;
    const m = caps.sort((a, b) => cost(a.piece) - cost(b.piece))[0];
    chess.move(m);
    line.push(m.from + m.to + (m.promotion || ''));
    movers.push(m.piece);
    won.push(PIECE_VALUE[m.captured]);
  }
  if (!line.length) return null;
  // work back from the end: a side takes only if that comes out ahead
  const value = new Array(won.length + 1).fill(0);
  for (let i = won.length - 1; i >= 0; i--) value[i] = won[i] - Math.max(0, value[i + 1]);
  if (value[0] < 1) return null;                 // the piece is safe enough after all
  const takesBack = value.length > 1 && value[1] > 0;   // is taking back the player's best?

  if (cost(movers[0]) < PIECE_VALUE[victim.type] && line.length >= 2) {
    const mine = PIECE_NAME[movers[0]];
    return {
      kind: 'cheaper', attackers, defenders, line: line.slice(0, 2),
      text: `Your ${name} on ${sq} is protected, but I can take it with my ${mine}. A ${mine} is worth less than a ${name}, so the swap is good for me.`,
      told: [`I take your ${name} on ${sq} with my ${mine}.`, `Say you take back with your ${PIECE_NAME[movers[1]]}.`],
      end: `You get my ${mine}, but it cost you a ${name}.`,
    };
  }
  // more attackers than defenders, and every one of them really can take
  if (attackers.length > defenders.length && line.length === 2 * defenders.length + 1) {
    const a = attackers.length, d = defenders.length;
    const told = line.map((_, i) => (i === 0 ? `I take your ${name} on ${sq} with my ${PIECE_NAME[movers[0]]}.`
      : i % 2 ? `Say you take back with your ${PIECE_NAME[movers[i]]}.`
        : `Then I take again with my ${PIECE_NAME[movers[i]]}.`));
    return {
      kind: 'count', attackers, defenders, line, told,
      text: `I have ${NUMBER[a]} pieces attacking ${sq}: my ${namePieces(attackers.map((x) => x.type))}. `
        + `You have only ${NUMBER[d]} protecting it: your ${namePieces(defenders.map((x) => x.type))}.`,
      end: `Each time you take back, I take again, and you run out of pieces first.${takesBack ? '' : ` The best you can do is let the ${name} go.`}`,
    };
  }
  return null;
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
  const result = { grade: 'ok', drop: 0, kind: null, bestUci: best.move, bestSan, refutation: [], refutationEnd: '', better: [], betterEnd: '', betterWhy: '', text: '', share: null };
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
  // What each line wins, looking only a few moves ahead: a capture deep in an engine line is not something
  // to tell a young player their move "loses".
  let punish = shownLine(afterFen, reply.pv, me);              // what the coach's best reply does to the player
  const missed = shownLine(fen, best.pv, me);                  // what the player's best move would have done
  const gap = scoreValue(best) + scoreValue(reply);            // how much better the engine thinks the best move is
  // What the move comes to once the coach has replied. A capture counts for what it took: taking a queen and
  // being taken back is a swap, not a lost queen.
  const took = (played.captured ? PIECE_VALUE[played.captured] : 0) + (played.promotion ? PIECE_VALUE[played.promotion] - 1 : 0);
  if (played.captured && took + punish.gain > -1) {
    // The player's capture can cost more than the coach's first swap shows: the coach takes something else
    // first and still takes back afterwards. Then the whole short line is the story, not just its first swap.
    const pv = finishSwap(afterFen, reply.pv);
    const whole = lineOutcome(afterFen, pv, me, SHORT);
    if (took + whole.gain <= -1) punish = { ...whole, line: pv.slice(0, Math.max(whole.plies, 1)), simple: false };
  }
  const got = took + punish.gain;
  const spare = missed.gain - got;                             // material the best move wins and this one does not
  const wonBack = { ...punish.won };                           // what the player took, on the move or in the line
  if (played.captured) wonBack[played.captured] = (wonBack[played.captured] || 0) + 1;
  // A loss or a win is only "real" when the engine's own judgement moves by about as much. If it does not,
  // the material would have gone anyway, or comes straight back.
  // And it has to be short enough to follow: one swap, or at most three moves.
  const clear = (line) => line.simple || line.plies <= 3;
  const loses = got <= -1 && gap >= 60 * -got && clear(punish);
  const couldWin = missed.gain >= 1 && spare >= 1 && gap >= 60 * spare && clear(missed);

  // An obvious better move: a quick checkmate, or material that could simply be taken. These are worth
  // stopping for even when the move played does little harm, because spotting them is the habit to build.
  let obvious = false;
  if (uci !== best.move) {
    const stillMating = reply.mate != null && reply.mate < 0;   // the move played forces checkmate anyway
    if (best.mate === 1 || (best.mate === 2 && !(stillMating && -reply.mate <= 3))) obvious = true;
    else if (!stillMating && missed.plies >= 1 && couldWin) {
      if (wpNow >= 90) obvious = spare >= 3 && gap >= 200;      // far ahead already: only for a whole piece
      else obvious = gap >= 100 && (spare >= 2 || (spare >= 1 && drop >= 5));
    }
  }
  // Otherwise do not nag when the game is still clearly won, or was already lost.
  const stillWinning = wpNow >= 80;
  const alreadyLost = wpBest <= 12;
  if (!obvious && (drop < 6 || stillWinning || alreadyLost)) return result;
  result.grade = drop >= 15 ? 'blunder' : drop >= 10 ? 'mistake' : obvious ? 'slip' : 'inaccuracy';
  const first = new Chess(afterFen);
  const r1 = playUci(first, reply.pv[0]);
  // The better move: the whole line when it wins something soon, otherwise the one move is the point.
  const winsSomething = couldWin || missed.mate || missed.queened === me;
  result.better = winsSomething ? missed.line : best.pv.slice(0, 1);
  if (missed.mate) result.betterEnd = '';
  else if (couldWin) result.betterEnd = endWords('you', missed.won, missed.lost);

  if (reply.mate != null && reply.mate > 0) {
    if (reply.mate <= 3) {
      result.kind = 'mated';
      result.text = reply.mate === 1 ? 'That lets me checkmate you on my next move.' : `That lets me force checkmate in ${reply.mate} moves.`;
      result.refutation = reply.pv.slice(0, reply.mate * 2 - 1);
    } else {
      result.kind = 'attack';
      result.text = 'That gives me a winning attack on your king.';
      result.refutation = reply.pv.slice(0, 3);
      result.refutationEnd = 'From here I can force checkmate, whatever you do.';
    }
  } else if (best.mate != null && best.mate > 0) {
    result.kind = 'missed-mate';
    if (best.mate <= 3) {
      result.text = best.mate === 1 ? 'You missed a checkmate in one move.' : `You missed a forced checkmate in ${best.mate} moves.`;
      result.better = best.pv.slice(0, best.mate * 2 - 1);
      result.betterWhy = best.mate === 1 ? 'It is checkmate.' : 'It forces checkmate.';
    } else {
      result.text = 'You missed a winning attack on my king.';
      result.better = best.pv.slice(0, 1);
      result.betterWhy = 'It starts an attack that ends in checkmate.';
    }
    result.betterEnd = '';
  } else if (punish.queened && punish.queened !== me) {
    result.kind = 'hangs';
    result.text = 'That lets me get a pawn through to make a new queen.';
    result.refutation = punish.line;
  } else if (loses && !(couldWin && missed.gain >= 2 && missed.gain > -got)) {
    result.kind = 'hangs';
    result.refutation = punish.line;
    result.refutationEnd = endWords('I', punish.lost, wonBack);
    if (!couldWin && missed.gain >= 0) result.betterWhy = 'It keeps your pieces safe.';
    const taken = r1?.captured;
    // a protected piece that is lost all the same: say how the counting goes
    const story = taken && !r1.flags.includes('e') ? swapStory(afterFen, r1.to) : null;
    if (story && story.kind !== 'free') {
      const simple = !played.captured && Math.abs(-got - PIECE_VALUE[taken]) <= 1;
      result.text = `${simple ? `That move loses your ${PIECE_NAME[taken]}.` : `That move loses ${describeSwing(punish.lost, wonBack)}.`} ${story.text}`;
      result.refutation = story.line;
      result.refutationTold = story.told;
      result.refutationEnd = story.kind === 'count' ? story.end : `${story.end} ${result.refutationEnd}`;
    } else if (taken && punish.simple && !played.captured && Math.abs(-got - PIECE_VALUE[taken]) <= 1) {
      // the simple case: the first capture, and any taking back on that square, is the whole story
      result.text = `That move loses your ${PIECE_NAME[taken]}. I can take it on ${r1.to}.`;
    } else {
      const what = describeSwing(punish.lost, wonBack);
      const how = taken ? ` It starts with me taking your ${PIECE_NAME[taken]} on ${r1.to}.` : r1 && first.inCheck() ? ' It starts with a check.' : '';
      result.text = `That move loses ${what}.${how}`;
    }
  } else if (couldWin || missed.queened === me) {
    result.kind = 'missed-win';
    const what = missed.queened === me && missed.gain >= 8 ? 'a new queen' : describeSwing(missed.won, missed.lost);
    result.text = what === 'material' ? 'You missed a chance to win material.' : `You missed a chance to win ${what}.`;
    result.betterWhy = `It wins ${what}.`;
  } else {
    result.kind = 'weaker';
    // Nothing is lost at once, but the position gets worse. explain.js looks for the reasons.
    result.text = result.grade === 'blunder' ? 'That move makes your position much worse.'
      : result.grade === 'mistake' ? 'That move makes your position worse.'
      : `That is not quite the best. ${bestSan} was a little better.`;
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
  const out = lineOutcome(fen, best.pv, me, SHORT);   // only what can be won within a few moves counts as concrete
  if (best.mate != null && best.mate > 0) {
    return best.mate <= 3 ? { rise, kind: 'mate', mateIn: best.mate, what: 'checkmate', bestUci: best.move }
      : { rise, kind: 'attack', what: 'a winning attack', bestUci: best.move };
  }
  if (out.queened === me && out.gain >= 8) return { rise, kind: 'material', what: 'a new queen', bestUci: best.move };
  if (out.gain >= 1) return { rise, kind: 'material', what: describeSwing(out.won, out.lost), bestUci: best.move };
  // Nothing to take: only worth a word when the move was a good deal worse than it should have been.
  if (rise < needed + 6) return null;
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
 * Choose a slip: a move that loses about the right amount, and that the player can punish simply, by
 * winning material within three moves or giving a quick checkmate (so it is findable, and so the coach can
 * honestly say it has left something). Returns a move, or null if there is no suitable one.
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
    const player = c.turn();
    const out = lineOutcome(c.fen(), l.pv.slice(1), player, SHORT);
    if (out.gain >= 1 || out.mate) pool.push(l);
  }
  if (!pool.length) return null;
  return pool[Math.floor(random() * pool.length)].move;
}

// ------------------------------------------------------------ things the coach says
const QUIET_SLIP_LINES = [
  'That was not my best move. There is a strong reply, if you can find it.',
  'Hmm. I think I have let you get the better of this position.',
];
const SLIP_LINES = [
  "I've just made a mistake. Can you see how to punish it?",
  "Oops. That move of mine was not good. What can you do about it?",
  "There's something you can exploit here. Look carefully.",
  "I've left you a chance. Look at your checks and captures.",
];
const FOUND_LINES = ['You found it. Well spotted.', 'Yes. That is the way to punish it.', 'Exactly right.'];

/** What the coach says when it has left a chance. A chance with nothing to take gets a quieter line. */
export function slipLine(n, kind = 'material') {
  const lines = kind === 'position' ? QUIET_SLIP_LINES : SLIP_LINES;
  return lines[n % lines.length];
}
export function foundLine(n) { return FOUND_LINES[n % FOUND_LINES.length]; }

/** What the first hint says about a chance, without giving the move away. */
export function chanceHint(chance) {
  if (chance.kind === 'mate') return chance.mateIn === 1 ? 'There is a checkmate in one move.' : `There is a forced checkmate in ${chance.mateIn} moves.`;
  if (chance.kind === 'attack') return 'You can start a winning attack on my king. Look at your checks.';
  if (chance.kind === 'material') return chance.what === 'material' ? 'You can win material.' : `You can win ${chance.what}.`;
  return 'There is a move that makes your position much better.';
}

/** A nudge after a move has been taken back. */
export function retryNudge(kind) {
  if (kind === 'attack') return 'Have another look. Before you move, ask how safe your king is.';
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
