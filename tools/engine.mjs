// Thin UCI wrapper around the Stockfish WASM build (dev-only; never shipped in the app).
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';

const require = createRequire(import.meta.url);

export class Engine {
  constructor({ flavor = 'single', hashMb = 64 } = {}) {
    const path = require('stockfish').findEngine(flavor);
    this.proc = spawn(process.execPath, [path], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.rl = createInterface({ input: this.proc.stdout });
    this.listeners = new Set();
    this.rl.on('line', (line) => { for (const fn of [...this.listeners]) fn(line); });
    this.queue = Promise.resolve();
    this.ready = this._cmdUntil('uci', (l) => l === 'uciok')
      .then(() => this._cmdUntil(`setoption name Hash value ${hashMb}\nisready`, (l) => l === 'readyok'));
  }

  _send(text) { this.proc.stdin.write(text + '\n'); }

  _cmdUntil(text, done, onLine) {
    return new Promise((resolve) => {
      const fn = (line) => {
        if (onLine) onLine(line);
        if (done(line)) { this.listeners.delete(fn); resolve(); }
      };
      this.listeners.add(fn);
      this._send(text);
    });
  }

  /**
   * Analyse a position. Scores are from the side to move's point of view.
   * Returns lines sorted best first: [{ move, cp, mate, pv: [uci...] }]
   */
  analyse(fen, { depth = 18, multipv = 1, searchmoves = null } = {}) {
    const run = async () => {
      await this.ready;
      const lines = new Map();
      await this._cmdUntil(`setoption name MultiPV value ${multipv}\nisready`, (l) => l === 'readyok');
      const go = `position fen ${fen}\ngo depth ${depth}` + (searchmoves ? ` searchmoves ${searchmoves.join(' ')}` : '');
      await this._cmdUntil(go, (l) => l.startsWith('bestmove'), (l) => {
        const m = l.match(/^info .*?depth (\d+) .*?multipv (\d+) score (cp|mate) (-?\d+).*? pv (.+)$/);
        if (!m || / (upperbound|lowerbound) /.test(l)) return;
        const pv = m[5].trim().split(/\s+/);
        lines.set(+m[2], {
          move: pv[0], depth: +m[1],
          cp: m[3] === 'cp' ? +m[4] : null,
          mate: m[3] === 'mate' ? +m[4] : null,
          pv,
        });
      });
      return [...lines.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  /** Set engine options, for example { UCI_LimitStrength: true, UCI_Elo: 1320 }. */
  setOptions(options) {
    const run = async () => {
      await this.ready;
      const text = Object.entries(options).map(([k, v]) => `setoption name ${k} value ${v}`).join('\n');
      await this._cmdUntil(`${text}\nisready`, (l) => l === 'readyok');
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  /** The engine's own choice of move, as it would play with its current options. */
  bestMove(fen, { movetime = 150, searchmoves = null } = {}) {
    const run = async () => {
      await this.ready;
      let best = null;
      const go = `position fen ${fen}\ngo movetime ${movetime}` + (searchmoves ? ` searchmoves ${searchmoves.join(' ')}` : '');
      await this._cmdUntil(go, (l) => l.startsWith('bestmove'), (l) => {
        if (l.startsWith('bestmove')) best = l.split(' ')[1];
      });
      return best;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  quit() { try { this._send('quit'); } catch {} this.proc.kill(); }
}

/** Convert an engine line to a single comparable number (centipawns, mates far outside). */
export function scoreValue(line) {
  if (line.mate != null) return line.mate > 0 ? 100000 - line.mate * 100 : -100000 - line.mate * 100;
  return line.cp;
}

/** Winning chances in percent (0..100) for the side to move — the same curve Lichess uses. */
export function winPercent(line) {
  if (line.mate != null) return line.mate > 0 ? 100 : 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * line.cp)) - 1);
}

export function describe(line) {
  if (line.mate != null) return (line.mate > 0 ? '+' : '-') + 'M' + Math.abs(line.mate);
  return (line.cp >= 0 ? '+' : '') + (line.cp / 100).toFixed(2);
}

/** Exact result from the Lichess tablebase for positions with 7 pieces or fewer. Returns null if unavailable. */
export async function tablebase(fen) {
  const pieces = fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;
  if (pieces > 7) return null;
  try {
    const res = await fetch('https://tablebase.lichess.ovh/standard?fen=' + encodeURIComponent(fen), { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const j = await res.json();
    // category is from the side to move's point of view
    return { category: j.category, dtm: j.dtm, moves: (j.moves || []).map((m) => ({ san: m.san, uci: m.uci, category: m.category })) };
  } catch { return null; }
}
