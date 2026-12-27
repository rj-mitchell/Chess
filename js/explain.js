// The coach's reasons, in words.
//
// The engine says how good a move is, not why. This file looks at the board for things a player can
// check for themselves: a blocked pawn, a king that can no longer castle, a piece that is attacked, a new
// pin. Every sentence it produces is a plain fact about the position, tied to an idea from the lessons.
// For moves whose point lies deeper (a sacrifice, or a quiet move with a threat behind it) it asks the
// engine for the follow-up and tells that instead.
import { Chess } from './vendor/chess.js';
import { swapStory,
  PIECE_NAME, PIECE_VALUE, playUci, material, tellLine, shownLine, describeSwing, winPercent, advantageWords, sanOf,
} from './coach.js';

export const LESSON_TITLES = {
  'opening-principles': 'Opening principles', 'king-safety': 'Keep your king safe', 'piece-activity': 'Active pieces',
  'pawn-weaknesses': 'Weak pawns', outposts: 'Outposts', 'open-files': 'Rooks need open files', pins: 'Pins',
  'passed-pawns': 'Passed pawns', 'king-in-the-endgame': 'The king joins in', 'when-to-trade': 'When to trade pieces',
  forks: 'Forks', 'discovered-attacks': 'Discovered attacks', 'checks-captures-threats': 'Look before you move',
};

// ------------------------------------------------------------ board helpers
const FILES = 'abcdefgh';
const OTHER = { w: 'b', b: 'w' };
const fileOf = (sq) => FILES.indexOf(sq[0]);
const rankOf = (sq) => +sq[1] - 1;
const square = (f, r) => (f < 0 || f > 7 || r < 0 || r > 7 ? null : FILES[f] + (r + 1));
/** Rank counted from a side's own back rank: 0 is the back rank, 1 where its pawns start. */
const rel = (colour, sq) => (colour === 'w' ? rankOf(sq) : 7 - rankOf(sq));
const relSquare = (colour, f, r) => square(f, colour === 'w' ? r : 7 - r);
const HOME = { n: [1, 6], b: [2, 5] };   // files the knights and bishops start on

function allPieces(chess) {
  const list = [];
  for (const row of chess.board()) for (const p of row) if (p) list.push(p);
  return list;
}
const piecesOf = (chess, colour) => allPieces(chess).filter((p) => p.color === colour);
const pawnFiles = (chess, colour) => piecesOf(chess, colour).filter((p) => p.type === 'p').map((p) => fileOf(p.square));
const hasQueen = (chess, colour) => piecesOf(chess, colour).some((p) => p.type === 'q');

/** Knights and bishops still on the squares they started on. */
function minorsAtHome(chess, colour) {
  let n = 0;
  for (const t of ['n', 'b']) for (const f of HOME[t]) {
    const p = chess.get(relSquare(colour, f, 0));
    if (p && p.color === colour && p.type === t) n++;
  }
  return n;
}

function balance(chess, colour) {
  const m = material(chess);
  const pts = (side) => Object.entries(side).reduce((n, [t, c]) => n + PIECE_VALUE[t] * c, 0);
  return pts(m[colour]) - pts(m[OTHER[colour]]);
}

/** Is the piece on this square attacked by something cheaper, or attacked with nothing guarding it? */
function inDanger(chess, sq) {
  const p = chess.get(sq);
  if (!p || p.type === 'k') return false;
  const attackers = chess.attackers(sq, OTHER[p.color]);
  if (!attackers.length) return false;
  if (!chess.attackers(sq, p.color).length) return true;
  return Math.min(...attackers.map((a) => PIECE_VALUE[chess.get(a).type] || 99)) < PIECE_VALUE[p.type];
}

const DIRS = { b: [[1, 1], [1, -1], [-1, 1], [-1, -1]], r: [[1, 0], [-1, 0], [0, 1], [0, -1]] };
DIRS.q = [...DIRS.b, ...DIRS.r];

/** Walk from a square in one direction: how many empty squares, then the first two pieces met. */
function ray(chess, from, [df, dr]) {
  let f = fileOf(from) + df, r = rankOf(from) + dr, empty = 0;
  const hits = [];
  for (let sq = square(f, r); sq && hits.length < 2; f += df, r += dr, sq = square(f, r)) {
    const p = chess.get(sq);
    if (p) hits.push({ ...p, square: sq }); else if (!hits.length) empty++;
  }
  return { empty, first: hits[0] || null, second: hits[1] || null };
}

/** How many squares a bishop, rook or queen can reach. */
function reach(chess, sq) {
  const p = chess.get(sq);
  if (!p || !DIRS[p.type]) return 0;
  return DIRS[p.type].reduce((n, d) => { const r = ray(chess, sq, d); return n + r.empty + (r.first && r.first.color !== p.color ? 1 : 0); }, 0);
}

function isPassed(chess, sq, colour) {
  const f = fileOf(sq), r = rel(colour, sq);
  return !piecesOf(chess, OTHER[colour]).some((p) => p.type === 'p' && Math.abs(fileOf(p.square) - f) <= 1 && rel(colour, p.square) > r);
}

/** A square in the other half, guarded by a pawn, that no enemy pawn can ever attack. */
function isOutpost(chess, sq, colour) {
  const r = rel(colour, sq), f = fileOf(sq);
  if (r < 3 || r > 5) return false;
  if (!chess.attackers(sq, colour).some((a) => chess.get(a).type === 'p')) return false;
  return !piecesOf(chess, OTHER[colour]).some((p) => p.type === 'p' && Math.abs(fileOf(p.square) - f) === 1 && rel(colour, p.square) > r);
}

const doubledFiles = (chess, colour) => { const fs = pawnFiles(chess, colour); return [...new Set(fs.filter((f, i) => fs.indexOf(f) !== i))]; };
const list = (words) => (words.length <= 1 ? words[0] || '' : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const lowerFirst = (s) => (/^I\b/.test(s) ? s : s.replace(/^./, (c) => c.toLowerCase()));

// ------------------------------------------------------------ what a move does
/**
 * The good and bad points of one move, as facts about the board.
 * @param fen  position before the move
 * @param uci  the move
 * @param me   the player's colour, which decides who is "you" and who is "I"
 * @param pv   the engine's line starting with this move, if there is one (used to see what it prepares)
 * Returns { good: [...], bad: [...] }, each item { id, text, weight, lesson }, best first.
 */
export function moveFacts(fen, uci, me, pv = []) {
  const before = new Chess(fen);
  const c = before.turn(), foe = OTHER[c];
  const after = new Chess(fen);
  const mv = playUci(after, uci);
  const good = [], bad = [];
  if (!mv) return { good, bad };
  const mine = c === me;
  const S = mine ? 'You' : 'I', own = mine ? 'your' : 'my', Own = mine ? 'Your' : 'My', their = mine ? 'my' : 'your';
  const are = mine ? 'are' : 'am', theirs = mine ? 'mine' : 'yours', them = mine ? 'I' : 'you';
  const piece = PIECE_NAME[mv.piece];
  const moveNo = before.moveNumber();
  const castles = mv.san.startsWith('O-O');
  const wasInDanger = inDanger(before, mv.from);
  const atHome = minorsAtHome(before, c);
  const add = (bag, id, weight, text, lesson = null, extra = {}) => bag.push({ id, weight, text, lesson, ...extra });
  const lands = inDanger(after, mv.to);   // the piece can simply be taken where it now stands

  // ---- good points
  if (castles) add(good, 'castle', 5, `It castles. ${Own} king gets to safety and ${own} rook comes into the game.`, 'king-safety');
  if ((mv.piece === 'n' || mv.piece === 'b') && rel(c, mv.from) === 0 && HOME[mv.piece].includes(fileOf(mv.from)) && moveNo <= 14
    && !(mv.piece === 'n' && [0, 7].includes(fileOf(mv.to)))) {
    add(good, 'develops', 3, `It brings ${own} ${piece} into the game.`, 'opening-principles');
  }
  if (mv.piece === 'p' && !mv.captured && ['d4', 'e4', 'd5', 'e5'].includes(mv.to) && moveNo <= 15) {
    add(good, 'centre', 3, 'It puts a pawn in the centre.', 'opening-principles');
  }

  // new attacks by the piece that moved, and by pieces it uncovered
  const hit = [], uncovered = [];
  for (const t of piecesOf(after, foe)) {
    if (t.type === 'k') continue;
    const now = after.attackers(t.square, c), was = before.attackers(t.square, c);
    const loose = !after.attackers(t.square, foe).length;
    if (now.includes(mv.to) && !was.includes(mv.from) && (PIECE_VALUE[t.type] > PIECE_VALUE[mv.piece] || loose) && !(mv.piece === 'p' && t.type === 'p' && !loose)) hit.push(t);
    for (const a of now) {
      if (a === mv.to || was.includes(a)) continue;
      const by = after.get(a);
      if (PIECE_VALUE[t.type] > PIECE_VALUE[by.type] || loose) uncovered.push({ t, by });
    }
  }
  const check = after.inCheck();
  if (lands) hit.length = 0;              // an attack by a piece that is about to be taken is no attack
  const sameKind = hit.length >= 2 && new Set(hit.map((t) => t.type)).size < hit.length;
  if (hit.length >= 2 || (hit.length === 1 && check)) {
    const names = hit.map((t) => `${their} ${PIECE_NAME[t.type]}${sameKind ? ` on ${t.square}` : ''}`);
    add(good, 'fork', 7, check ? `It gives check and attacks ${list(names)} at the same time.` : `It attacks ${list(names)} at the same time.`, 'forks');
  } else if (hit.length === 1) {
    const t = hit[0];
    add(good, 'attacks', t.type === 'p' ? 4 : 5, `It attacks ${their} ${PIECE_NAME[t.type]} on ${t.square}${mv.piece === 'p' ? ' with a pawn, so it has to move' : ''}.`, null, { target: t.type });
  }
  if (uncovered.length) {
    const { t, by } = uncovered[0];
    add(good, 'discovers', 5, `It opens the way for ${own} ${PIECE_NAME[by.type]}, which now attacks ${their} ${PIECE_NAME[t.type]}.`, 'discovered-attacks');
  }
  if (check && !hit.length) {
    const rights = before.getCastlingRights(foe);
    const kingMustMove = after.moves({ verbose: true }).every((m) => m.piece === 'k');
    if ((rights.k || rights.q) && kingMustMove && !after.isCheckmate()) add(good, 'no-castle', 5, `It gives check. ${Their(their)} king has to move, so ${them} can never castle.`, 'king-safety');
  }

  // pins made by a bishop, rook or queen that has just moved
  if (DIRS[mv.piece] && !lands) {
    for (const d of DIRS[mv.piece]) {
      const r = ray(after, mv.to, d);
      if (!r.first || !r.second || r.first.color !== foe || r.second.color !== foe || r.first.type === 'k') continue;
      if (r.second.type === 'k' && r.first.type !== 'p') {
        add(good, 'pin', 5, `It pins ${their} ${PIECE_NAME[r.first.type]}. It cannot move, because ${their} king is behind it.`, 'pins');
      } else if (r.second.type === 'q' && PIECE_VALUE[r.first.type] === 3 && mv.piece !== 'q') {
        add(good, 'pin', 4, `It pins ${their} ${PIECE_NAME[r.first.type]} to ${their} queen.`, 'pins');
      }
    }
  }

  // defence
  if (wasInDanger && !inDanger(after, mv.to) && !castles) add(good, 'escapes', 6, `It moves ${own} ${piece} out of danger.`);
  for (const p of piecesOf(before, c)) {
    if (p.square === mv.from || p.type === 'k') continue;
    if (inDanger(before, p.square) && after.get(p.square)?.color === c && !inDanger(after, p.square)) {
      add(good, 'protects', 6, `It makes ${own} ${PIECE_NAME[p.type]} on ${p.square} safe.`);
      break;
    }
  }

  // rooks, knights, pawns and kings on good squares
  if (mv.piece === 'r' && moveNo > 8) {
    const f = fileOf(mv.to);
    const ownPawns = pawnFiles(after, c).includes(f), foePawns = pawnFiles(after, foe).includes(f);
    if (!ownPawns && fileOf(mv.from) !== f && pawnFiles(before, c).includes(fileOf(mv.from))) {
      add(good, 'open-file', 3, `It puts ${own} rook on ${foePawns ? 'a half-open' : 'an open'} file, where it can see down the board.`, 'open-files');
    }
    if (rel(c, mv.to) === 6 && rel(c, mv.from) !== 6 && piecesOf(after, foe).some((p) => p.type === 'p' && rel(c, p.square) === 6)) {
      add(good, 'seventh', 4, `It puts ${own} rook on the seventh rank, where it attacks ${their} pawns from the side.`, 'open-files');
    }
  }
  if (mv.piece === 'n' && isOutpost(after, mv.to, c) && !isOutpost(before, mv.from, c)) {
    add(good, 'outpost', 4, `${Own} knight lands on a strong square. No pawn of ${theirs} can ever chase it away.`, 'outposts');
  }
  if (mv.piece === 'p' && rel(c, mv.to) >= 4 && isPassed(after, mv.to, c)) {
    add(good, 'passed', 4, `It pushes ${own} passed pawn closer to becoming a queen.`, 'passed-pawns');
  }
  const heavy = (colour) => piecesOf(before, colour).reduce((n, p) => n + (['p', 'k'].includes(p.type) ? 0 : PIECE_VALUE[p.type]), 0);
  const endgame = heavy('w') <= 13 && heavy('b') <= 13;
  const mid = (sq) => Math.max(Math.abs(fileOf(sq) - 3.5), Math.abs(rankOf(sq) - 3.5));
  if (mv.piece === 'k' && !castles && endgame && mid(mv.to) < mid(mv.from)) {
    add(good, 'king-in', 3, 'In the endgame the king is a strong piece. This brings it towards the centre.', 'king-in-the-endgame');
  }
  const swap = mv.captured && PIECE_VALUE[mv.captured] === PIECE_VALUE[mv.piece] && PIECE_VALUE[mv.piece] >= 3 && after.attackers(mv.to, foe).length > 0;
  if (swap && balance(before, c) >= 2) add(good, 'trade-ahead', 3, `${S} ${are} ahead, so swapping pieces makes the extra material count for more.`, 'when-to-trade');
  if (mv.piece === 'p') {
    for (const p of piecesOf(after, c)) {
      if (p.type === 'b' && rel(c, p.square) === 0 && reach(after, p.square) - reach(before, p.square) >= 2) {
        add(good, 'opens-bishop', 2, `It opens a diagonal for ${own} bishop.`, 'piece-activity');
        break;
      }
    }
  }
  // what it gets ready for: a centre pawn push that this move supports
  if (pv.length >= 3 && !mv.captured) {
    const line = new Chess(fen);
    playUci(line, pv[0]);
    if (playUci(line, pv[1])) {
      const next = playUci(line, pv[2]);
      if (next && next.piece === 'p' && !next.captured && ['d4', 'e4', 'd5', 'e5'].includes(next.to) && after.attackers(next.to, c).includes(mv.to) && !before.attackers(next.to, c).includes(mv.from)) {
        add(good, 'prepares', 3, `It gets ready for ${next.san}, which puts a pawn in the centre with something to back it up.`, 'opening-principles');
      }
    }
  }

  // last resort: where the engine means to go next
  if (pv.length >= 3 && !good.length) {
    const line = new Chess(fen);
    playUci(line, pv[0]);
    const next = playUci(line, pv[1]) && playUci(line, pv[2]);
    if (next) add(good, 'plan', 1, `The idea is to follow up with ${next.san}.`);
  }

  // ---- bad points
  // pieces left where they can be taken: the one that moved, or one that was already under attack
  for (const p of piecesOf(after, c)) {
    if (PIECE_VALUE[p.type] < 3 || !inDanger(after, p.square)) continue;
    // a piece that has just taken something worth as much is being swapped, not left hanging
    if (p.square === mv.to && mv.captured && PIECE_VALUE[mv.captured] >= PIECE_VALUE[p.type]) continue;
    // when it is the player's piece, say how the counting goes: nothing protects it, too few protect it,
    // or something cheaper can take it
    const story = c === me ? swapStory(after.fen(), p.square) : null;
    const text = story ? story.text : p.square === mv.to
      ? `On ${mv.to} ${own} ${PIECE_NAME[p.type]} is attacked and not safely protected.`
      : `${Own} ${PIECE_NAME[p.type]} on ${p.square} is attacked and not safely protected.`;
    add(bad, `loose-${p.square}`, 6, text);
  }
  const rights = before.getCastlingRights(c);
  if (mv.piece === 'k' && !castles && (rights.k || rights.q) && hasQueen(before, foe)) {
    add(bad, 'king-walk', 6, `Now ${lowerFirst(S)} can never castle, so ${own} king will be hard to keep safe.`, 'king-safety');
  }
  const king = piecesOf(before, c).find((p) => p.type === 'k');
  const kf = fileOf(king.square);
  const castled = rel(c, king.square) === 0 && (kf >= 6 || kf <= 2) && !rights.k && !rights.q;
  if (mv.piece === 'p' && castled && rel(c, mv.from) === 1 && Math.abs(fileOf(mv.from) - kf) <= 1 && hasQueen(before, foe)
    && !([0, 7].includes(fileOf(mv.from)) && rel(c, mv.to) === 2) && !mv.captured) {
    add(bad, 'shelter', 4, `That pawn was part of the wall in front of ${own} king. Moving it leaves holes for ${their} pieces.`, 'king-safety');
  }
  if (mv.piece === 'p' && fileOf(mv.from) === 5 && rel(c, mv.from) === 1 && !castled && kf === 4 && moveNo <= 10 && !mv.captured && hasQueen(before, foe)) {
    add(bad, 'f-pawn', 4, `Moving the f-pawn this early opens a line straight to ${own} king.`, 'king-safety');
  }
  if (mv.piece === 'n' && [0, 7].includes(fileOf(mv.to)) && ![0, 7].includes(fileOf(mv.from)) && !mv.captured && !check && !wasInDanger) {
    add(bad, 'rim', 3, 'A knight on the edge of the board covers only a few squares.', 'piece-activity');
  }
  if (['n', 'b', 'q'].includes(mv.piece) && rel(c, mv.to) === 0 && rel(c, mv.from) > 0 && !mv.captured && !wasInDanger) {
    add(bad, 'backwards', 3, `That takes ${own} ${piece} backwards, to a square where it does less.`, 'piece-activity');
  }
  const fromHome = rel(c, mv.from) === 0 && (HOME[mv.piece] || []).includes(fileOf(mv.from));
  if (['n', 'b'].includes(mv.piece) && !fromHome && moveNo <= 10 && !mv.captured && !wasInDanger && atHome >= 2 && !check) {
    add(bad, 'twice', 4, `${S} have moved that ${piece} again while other pieces are still waiting at home.`, 'opening-principles');
  }
  if (mv.piece === 'q' && rel(c, mv.from) === 0 && fileOf(mv.from) === 3 && moveNo <= 8 && !mv.captured && atHome >= 2) {
    add(bad, 'early-queen', 3, `${Own} queen has come out early. It can be chased around while the other side brings pieces out.`, 'opening-principles');
  }
  const flank = [0, 1, 6, 7].includes(fileOf(mv.from));
  const fianchetto = [1, 6].includes(fileOf(mv.from)) && rel(c, mv.to) === 2;
  if (mv.piece === 'p' && flank && !fianchetto && moveNo <= 8 && !mv.captured && atHome >= 2 && !hit.length) {
    add(bad, 'flank-pawn', 3, `That pawn move does not help ${own} pieces. In the opening, each move should bring a piece out or fight for the centre.`, 'opening-principles');
  }
  if (['n', 'b', 'q'].includes(mv.piece) && rel(c, mv.to) === 2 && [3, 4].includes(fileOf(mv.to))) {
    const f = fileOf(mv.to);
    const pawn = before.get(relSquare(c, f, 1));
    const shutIn = before.get(relSquare(c, f === 3 ? 2 : 5, 0));
    if (pawn && pawn.type === 'p' && pawn.color === c && shutIn && shutIn.type === 'b' && shutIn.color === c) {
      add(bad, 'blocks-pawn', 5, `${Own} ${piece} now stands in front of ${own} ${FILES[f]}-pawn. The pawn cannot move, so the bishop behind it is shut in.`, 'piece-activity');
    }
  }
  if (swap && balance(before, c) <= -2) add(bad, 'trade-behind', 4, `${S} ${are} behind, so swapping pieces helps the side that is ahead.`, 'when-to-trade');

  const byWeight = (a, b) => b.weight - a.weight;
  return { good: good.sort(byWeight), bad: bad.sort(byWeight) };
}

function Their(their) { return their.replace(/^./, (ch) => ch.toUpperCase()); }

// ------------------------------------------------------------ a quiet move that makes the position worse
/**
 * Why a move that loses nothing at once is still worse than the best one.
 * @param before  engine lines for `fen` (player to move), best first
 * @param after   engine lines for the position after the move (coach to move), best first
 * Returns { why: [sentences about the move played], allows: sentence about the coach's reply or null,
 *           better: [sentences about the best move, starting with its name], points: the same without the name,
 *           sacrifice: true if the best move gives up material,
 *           lesson: the id of a lesson on the main point, or null }
 */
export function explainWeaker(fen, uci, before, after) {
  const me = new Chess(fen).turn();
  const best = before[0];
  const bestSan = sanOf(fen, best.move);
  const played = moveFacts(fen, uci, me);
  const ideal = moveFacts(fen, best.move, me, best.pv);
  // a point that both moves share is not the difference between them
  const ids = (facts) => new Set(facts.map((f) => f.id));
  const bad = played.bad.filter((f) => !ids(ideal.bad).has(f.id));
  const good = ideal.good.filter((f) => !ids(played.good).has(f.id));

  const chess = new Chess(fen);
  const mv = playUci(chess, uci);
  const afterFen = chess.fen();
  const sacrifice = givesUp(fen, best.move) || shownLine(fen, best.pv, me).gain <= -1;
  // Is the move played poor in itself, or was there one move far stronger than everything else?
  // In the second case the lesson is the move that was missed, and only a serious fault is worth adding.
  const second = before[1];
  const special = sacrifice || (!!second && winPercent(best) - winPercent(second) >= 6);
  const faults = special ? bad.filter((f) => f.weight >= 5) : bad;
  const why = faults.slice(0, 1).map((f) => f.text);
  let lesson = faults[0]?.lesson || null;

  // doubled pawns that come from the swap the move starts or allows
  if (!why.length && after.length) {
    const swap = shownLine(afterFen, after[0].pv, me);
    const end = new Chess(afterFen);
    for (const m of swap.line) playUci(end, m);
    const fresh = swap.plies ? doubledFiles(end, me).filter((f) => !doubledFiles(new Chess(fen), me).includes(f)) : [];
    if (fresh.length && swap.gain === 0) {
      why.push(`After the swap you are left with doubled pawns on the ${FILES[fresh[0]]}-file. They cannot protect each other.`);
      lesson = 'pawn-weaknesses';
    }
  }

  // what the coach can now do
  let allows = null;
  if (after.length) {
    const reply = after[0];
    const probe = new Chess(afterFen);
    const rm = playUci(probe, reply.move);
    let facts = moveFacts(afterFen, reply.move, me, reply.pv).good.filter((f) => f.weight >= 3);
    // after a capture only the sharper points are worth a sentence
    if (rm?.captured) facts = facts.filter((f) => ['fork', 'pin', 'no-castle', 'discovers'].includes(f.id) || (f.id === 'attacks' && f.target !== 'p'));
    if (facts.length && rm) {
      allows = `Now I can play ${rm.san}. ${facts[0].text}`;
      lesson ||= facts[0].lesson;
    }
  }

  const better = [];
  if (sacrifice) better.push(`${bestSan} was much stronger. It gives something up, but it works here.`);
  else if (good.length) {
    better.push(`${bestSan} was ${special ? 'much stronger' : 'better'}. ${good[0].text}`);
    if (good[1] && good[1].weight >= 4) better.push(good[1].text);
    lesson ||= good[0].lesson;
  } else better.push(`${bestSan} was ${special ? 'much stronger' : 'better'}.`);
  const points = sacrifice ? [] : good.slice(0, 2).filter((f, i) => i === 0 || f.weight >= 4).map((f) => f.text);
  return { why, allows, better, points, sacrifice, special, lesson, bestSan, moved: mv?.san, fault: faults[0]?.id || null };
}

/** Does this move give up material straight away: a piece put where it can be taken, or used to take something cheaper? */
export function givesUp(fen, uci) {
  const chess = new Chess(fen);
  const c = chess.turn();
  const mv = playUci(chess, uci);
  if (!mv || mv.piece === 'k' || mv.piece === 'p') return false;
  const takers = chess.attackers(mv.to, OTHER[c]);
  if (!takers.length) return false;
  const got = mv.captured ? PIECE_VALUE[mv.captured] : 0;
  const cheapest = Math.min(...takers.map((a) => PIECE_VALUE[chess.get(a).type] || 99));
  const guarded = chess.attackers(mv.to, c).length > 0;
  // taken for nothing, or by something cheaper, and what it took does not make up for it
  return (!guarded || cheapest < PIECE_VALUE[mv.piece]) && got < PIECE_VALUE[mv.piece] - (guarded ? cheapest : 0) && got + 1 < PIECE_VALUE[mv.piece];
}

// ------------------------------------------------------------ the idea behind a move, with the engine's help
/** The same position with the other side to move, or null if that cannot be done (a side is in check). */
export function passFen(fen) {
  const chess = new Chess(fen);
  if (chess.inCheck()) return null;
  const parts = fen.split(' ');
  parts[1] = OTHER[parts[1]];
  parts[3] = '-';
  try { const flipped = new Chess(parts.join(' ')); return flipped.inCheck() ? null : parts.join(' '); } catch { return null; }
}

/** What a side gets for material it has given up: plain facts about the other king and the pieces near it. */
export function compensation(chess, me) {
  const foe = OTHER[me];
  const out = [];
  const king = piecesOf(chess, foe).find((p) => p.type === 'k');
  const rights = chess.getCastlingRights(foe);
  const r = rel(foe, king.square), f = fileOf(king.square);
  if (hasQueen(chess, me)) {
    if (r >= 2) out.push(`my king has been dragged out to ${king.square}, in front of its own pawns`);
    else if (!rights.k && !rights.q && f >= 2 && f <= 5) out.push('my king is stuck in the middle and can never castle');
    // pieces bearing down on the king's square and the squares next to it
    const zone = [];
    for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) { const sq = square(f + df, rankOf(king.square) + dr); if (sq) zone.push(sq); }
    const aimers = new Set();
    for (const sq of zone) for (const a of chess.attackers(sq, me)) if (!['p', 'k'].includes(chess.get(a).type)) aimers.add(a);
    if (aimers.size >= 2) out.push(`your ${list([...aimers].map((a) => PIECE_NAME[chess.get(a).type]))} are aiming at it`);
  }
  // a pinned defender
  for (const p of piecesOf(chess, me)) {
    if (!DIRS[p.type]) continue;
    for (const d of DIRS[p.type]) {
      const line = ray(chess, p.square, d);
      if (line.first && line.second && line.first.color === foe && line.second.color === foe && line.second.type === 'k' && !['k', 'p'].includes(line.first.type)) {
        out.push(`my ${PIECE_NAME[line.first.type]} on ${line.first.square} is pinned and cannot move`);
      }
    }
  }
  const out2 = minorsAtHome(chess, foe) - minorsAtHome(chess, me);
  if (out2 >= 2) out.push('you have more pieces in the game than I do');
  return [...new Set(out)].slice(0, 3);
}

/**
 * The idea behind a move that does not explain itself: a sacrifice, a win that takes several moves, or a
 * quiet move with a threat behind it. Asks the engine for the follow-up.
 * @param analyse  (fen, { depth, multipv, searchmoves }) => engine lines
 * @param threats  also look for a threat behind a quiet move (two more engine calls)
 * Returns null if there is nothing more to say, or
 *   { line: moves to play on the board (from `fen`), told: a sentence for each, end: closing sentences }
 */
export async function explainIdea(fen, bestUci, pv, me, analyse, { threats = true } = {}) {
  const start = new Chess(fen);
  const bestSan = sanOf(fen, bestUci);
  const short = shownLine(fen, pv, me);
  const first = new Chess(fen);
  const mv = playUci(first, bestUci);
  if (!mv) return null;

  // 1. Material is given up, or the line is too long to have been shown already: follow it further.
  const tangled = short.gain >= 1 && !(short.simple || short.plies <= 3);
  const gift = short.gain <= -1 || givesUp(fen, bestUci);
  if (gift || tangled) {
    const deep = await analyse(fen, { depth: 14, multipv: 1, searchmoves: [bestUci], movetime: 6000 });
    const line = deep[0]?.pv?.length ? deep[0].pv : pv;
    const walk = new Chess(fen);
    const base = balance(start, me);
    let payoff = 0, lowest = 0, mate = false;
    const diffs = [];
    for (let i = 0; i < line.length && i < 11; i++) {
      if (!playUci(walk, line[i])) break;
      diffs.push(balance(walk, me) - base);
      lowest = Math.min(lowest, diffs[i]);
      if (walk.isCheckmate()) { mate = walk.turn() !== me; payoff = i + 1; break; }
      // the material is back (or more) and the next move does not take anything: the dust has settled
      const next = line[i + 1] && new Chess(walk.fen());
      const calm = !next || !playUci(next, line[i + 1])?.captured;
      if (i >= 2 && calm && walk.turn() !== me && (diffs[i] >= 1 || (diffs[i] >= 0 && lowest < 0))) { payoff = i + 1; break; }
    }
    if (payoff) {
      const shown = line.slice(0, payoff);
      const told = tellLine(fen, shown, me);
      const net = diffs[payoff - 1];
      const end = mate ? [] : [net >= 1 ? `So after ${Math.ceil(payoff / 2)} moves you come out ${net} ${net === 1 ? 'point' : 'points'} ahead.` : 'So you win the material back.'];
      if (!mate && net <= 0) end.push(...sentences(compensation(walk, me), 'And look at what else you have: '));
      return { line: shown, told, end, intro: lowest < 0 ? `${bestSan} gives something up to get more back. Watch.` : `${bestSan} takes a few moves to work. Watch.` };
    }
    if (!gift) return null;
    // No material comes back in sight: stop once the forcing moves are over and say what was bought.
    const cut = new Chess(fen);
    let n = 0;
    for (; n < line.length && n < 7; n++) {
      const wasCheck = cut.inCheck();
      const m = playUci(cut, line[n]);
      if (!m) break;
      if (n >= 3 && !m.captured && !wasCheck && !cut.inCheck()) { cut.undo(); break; }
    }
    const shown = line.slice(0, n);
    const told = tellLine(fen, shown, me);
    const m0 = material(start), m1 = material(cut);
    const lost = {}, won = {};
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      if (m0[me][t] > m1[me][t]) lost[t] = m0[me][t] - m1[me][t];
      if (m0[OTHER[me]][t] > m1[OTHER[me]][t]) won[t] = m0[OTHER[me]][t] - m1[OTHER[me]][t];
    }
    const price = describeSwing(lost, won);
    const got = compensation(cut, me);
    const share = deep[0] ? winPercent(deep[0]) : null;
    const end = [price === 'material' ? 'You have given up material.' : `You have given up ${price}.`];
    if (got.length) end.push(...sentences(got, 'But look at what you get for it: '));
    if (share != null && share >= 56) end.push(`That is why the engine still says ${lowerFirst(advantageWords(share))}.`);
    else if (!got.length) end.push('The engine has looked further ahead than I can show and still prefers this. Only play a move like this when you can see the follow-up.');
    return { line: shown, told, end, intro: `${bestSan} is a sacrifice. Watch what it does.` };
  }

  if (!threats) return null;
  // 2. A quiet move: what does it threaten if nothing is done about it?
  const afterBest = first.fen();
  const idle = passFen(afterBest);
  if (idle) {
    const threat = (await analyse(idle, { depth: 10, multipv: 1, movetime: 3000 }))[0];
    if (threat) {
      const out = shownLine(idle, threat.pv, me);
      const mating = threat.mate != null && threat.mate > 0 && threat.mate <= 2;
      if (mating || (out.gain >= 2 && (out.simple || out.plies <= 3))) {
        const moves = mating ? threat.pv.slice(0, threat.mate * 2 - 1) : out.line;
        const told = tellLine(idle, moves, me);
        return {
          line: [bestUci], told: [], follow: { fen: idle, line: moves },
          end: [`${bestSan} comes with a threat. If I do nothing about it, ${lowerFirst(told[0])}${told.length > 1 ? ` ${told.slice(1).join(' ')}` : ''}`,
            'So I have to spend my move dealing with that.'],
        };
      }
    }
  }
  // 3. Or was there a threat of the coach's that it deals with?
  const idleNow = passFen(fen);
  if (idleNow) {
    const threat = (await analyse(idleNow, { depth: 10, multipv: 1, movetime: 3000 }))[0];
    if (threat) {
      const out = shownLine(idleNow, threat.pv, me);
      if (out.gain <= -2 && (out.simple || out.plies <= 3) && pv[1] !== threat.pv[0]) {
        const told = tellLine(idleNow, out.line, me);
        return { line: [bestUci], told: [], end: [`I had a threat: ${lowerFirst(told[0])}${told.length > 1 ? ` ${told.slice(1).join(' ')}` : ''}`, `${bestSan} is the way to meet it.`] };
      }
    }
  }
  return null;
}

/** A lead-in, then each point as a sentence of its own. */
function sentences(parts, lead) {
  if (!parts.length) return [];
  return [lead.trim().replace(/:$/, '.'), ...parts.map((t) => `${t.replace(/^./, (ch) => ch.toUpperCase())}.`)];
}
