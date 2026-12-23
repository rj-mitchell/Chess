// One "find the move" exercise on a board: used by lesson steps and by puzzles.
import { Chess } from './vendor/chess.js';
import { sleep } from './util.js';

export function legalDests(chess) {
  const dests = new Map();
  for (const m of chess.moves({ verbose: true })) {
    if (!dests.has(m.from)) dests.set(m.from, new Set());
    dests.get(m.from).add(m.to);
  }
  return dests;
}

export function kingInCheck(chess) {
  if (!chess.inCheck()) return null;
  const turn = chess.turn();
  for (const row of chess.board()) for (const p of row) if (p && p.type === 'k' && p.color === turn) return p.square;
  return null;
}

/** Show a chess.js position on the board. */
export function showPosition(board, chess, { animate = true, lastMove } = {}) {
  board.setPosition(chess.fen(), { animate });
  board.setLastMove(lastMove ? [lastMove.from, lastMove.to] : null);
  board.setCheck(kingInCheck(chess));
}

/** Turn a Lichess puzzle record [id, fen, "uci uci ...", rating] into an exercise description. */
export function puzzleToExercise(puzzle) {
  const [, fen, moves] = puzzle;
  const chess = new Chess(fen);
  const sans = moves.split(' ').map((u) => chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
  return { fen, setup: sans[0], line: sans.slice(1) };
}

export class Exercise {
  /**
   * @param board   Board instance
   * @param spec    { fen, setup?, line, alsoGood?, wrong? }  (moves in SAN; line starts with the player's move;
   *                a player's entry may be a list of accepted moves)
   * @param events  { onCorrect(done), onWrong(san, message), onAlsoGood(san), onSolved(), onReady(colour) }
   */
  constructor(board, spec, events = {}) {
    this.board = board;
    this.spec = spec;
    this.events = events;
    this.chess = new Chess(spec.fen);
    this.ply = 0;
    this.mistakes = 0;
    this.helped = false;
    this.solved = false;
    this.busy = false;
    this.dead = false;
    this.hintLevel = 0;
    this.last = null;
    this.alsoGood = new Set(spec.alsoGood || []);
    board.onMove = (from, to, promotion) => this._played(from, to, promotion);
  }

  /** Colour the player is solving for. */
  get colour() {
    const turn = new Chess(this.spec.fen).turn();
    return this.spec.setup ? (turn === 'w' ? 'b' : 'w') : turn;
  }

  async start() {
    this.board.setOrientation(this.spec.orientation || this.colour);
    showPosition(this.board, this.chess, { animate: false });
    this.board.setMovable(null);
    if (this.spec.setup) {
      this.busy = true;
      await sleep(550);
      if (this.dead) return;
      this.last = this.chess.move(this.spec.setup);
      showPosition(this.board, this.chess, { lastMove: this.last });
      await sleep(250);
      this.busy = false;
    }
    if (this.dead) return;
    this._unlock();
    this.events.onReady?.(this.colour);
  }

  destroy() { this.dead = true; this.board.onMove = null; this.board.setMovable(null); }

  _accepted() {
    const el = this.spec.line[this.ply];
    return Array.isArray(el) ? el : [el];
  }

  _unlock() {
    if (this.dead || this.solved) return;
    this.board.setMovable(legalDests(this.chess));
  }

  async _played(from, to, promotion) {
    if (this.busy || this.solved || this.dead) return;
    let mv;
    try { mv = this.chess.move({ from, to, promotion }); } catch { showPosition(this.board, this.chess, { lastMove: this.last }); return; }
    this.busy = true;
    this.board.setMovable(null);
    this.board.clearAnnotations();
    showPosition(this.board, this.chess, { lastMove: mv });
    const accepted = this._accepted();
    const isMate = this.chess.isCheckmate();

    if (isMate || accepted.includes(mv.san)) {
      this.hintLevel = 0;
      this.last = mv;
      this.board.flash(mv.to, 'good');
      const done = isMate || this.ply >= this.spec.line.length - 1;
      if (done) { this.solved = true; this.busy = false; this.events.onCorrect?.(true); this.events.onSolved?.(); return; }
      this.events.onCorrect?.(false);
      // If the player chose an accepted alternative, the line carries on the same way.
      this.ply++;
      await sleep(450);
      if (this.dead) return;
      this.last = this.chess.move(this.spec.line[this.ply]);
      showPosition(this.board, this.chess, { lastMove: this.last });
      this.ply++;
      await sleep(220);
      this.busy = false;
      this._unlock();
      return;
    }

    const good = this.alsoGood.has(mv.san);
    this.board.flash(mv.to, good ? 'ok' : 'bad', 750);
    if (good) this.events.onAlsoGood?.(mv.san);
    else { this.mistakes++; this.events.onWrong?.(mv.san, this.ply === 0 ? this.spec.wrong?.[mv.san] : undefined); }
    await sleep(750);
    if (this.dead) return;
    this.chess.undo();
    showPosition(this.board, this.chess, { lastMove: this.last });
    this.busy = false;
    this._unlock();
  }

  /** First call marks the piece to move; second call shows where it goes. Returns the level shown. */
  hint() {
    if (this.solved || this.busy) return 0;
    this.helped = true;
    this.hintLevel = Math.min(2, this.hintLevel + 1);
    const c = new Chess(this.chess.fen());
    const mv = c.move(this._accepted()[0]);
    this.board.setMarks([`${mv.from}:blue`]);
    this.board.setArrows(this.hintLevel > 1 ? [`${mv.from}${mv.to}:blue`] : []);
    return this.hintLevel;
  }

  /** Play out the rest of the line for the player: an arrow first, then the move, with time to look. */
  async reveal() {
    if (this.solved || this.dead) return;
    this.helped = true;
    this.revealed = true;
    this.busy = true;
    this.board.setMovable(null);
    this.board.clearAnnotations();
    await sleep(400);
    while (this.ply < this.spec.line.length && !this.dead) {
      const el = this.spec.line[this.ply];
      const san = Array.isArray(el) ? el[0] : el;
      const mine = this.ply % 2 === 0;
      const peek = new Chess(this.chess.fen()).move(san);
      this.board.setArrows([`${peek.from}${peek.to}:${mine ? 'green' : 'blue'}`]);
      await sleep(mine ? 1100 : 800);
      if (this.dead) return;
      this.board.setArrows([]);
      this.last = this.chess.move(san);
      showPosition(this.board, this.chess, { lastMove: this.last });
      this.ply++;
      await sleep(this.ply < this.spec.line.length ? 1000 : 300);
    }
    if (this.dead) return;
    this.solved = true;
    this.busy = false;
    this.events.onSolved?.();
  }

  get clean() { return this.mistakes === 0 && !this.helped; }
}
