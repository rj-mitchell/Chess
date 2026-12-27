// Talks to the Stockfish chess engine, which runs in a background worker so the page stays smooth.
// One search runs at a time; requests queue up behind each other.

const ENGINE_URL = new URL('./vendor/stockfish/stockfish-19-lite-single.js', import.meta.url);

export class Engine {
  constructor() {
    this.worker = new Worker(ENGINE_URL);
    this.listeners = new Set();
    this.dead = false;
    this.failed = null;
    this.worker.onmessage = (e) => {
      const line = typeof e.data === 'string' ? e.data : '';
      for (const fn of [...this.listeners]) fn(line);
    };
    this.worker.onerror = (e) => { this._fail(new Error(e.message || 'The chess engine could not start.')); };
    this.queue = Promise.resolve();
    this.ready = this._until('uci', (l) => l === 'uciok', null, 30000)
      .then(() => this._until('setoption name Hash value 16\nisready', (l) => l === 'readyok', null, 30000));
    this.ready.catch(() => {});
  }

  _fail(err) {
    this.failed = err;
    for (const fn of [...this.listeners]) fn(null);
  }

  /** Send text and wait for a line that satisfies `done`. Rejects if the engine dies or stays silent too long. */
  _until(text, done, onLine, timeout) {
    return new Promise((resolve, reject) => {
      if (this.failed) { reject(this.failed); return; }
      let timer = null;
      const stop = () => { this.listeners.delete(fn); clearTimeout(timer); };
      const fn = (line) => {
        if (line == null) { stop(); reject(this.failed || new Error('The chess engine stopped.')); return; }
        if (onLine) onLine(line);
        if (done(line)) { stop(); resolve(); }
      };
      if (timeout) timer = setTimeout(() => { stop(); reject(new Error('The chess engine did not answer.')); }, timeout);
      this.listeners.add(fn);
      for (const cmd of text.split('\n')) this.worker.postMessage(cmd);
    });
  }

  /**
   * Analyse a position. Scores are for the side to move.
   * Returns lines, best first: [{ move, cp, mate, pv: ['e2e4', ...], depth }]
   */
  analyse(fen, { depth = 12, multipv = 1, movetime = 4000, searchmoves = null } = {}) {
    const run = async () => {
      await this.ready;
      if (this.dead) throw new Error('The chess engine was closed.');
      const lines = new Map();
      await this._until(`setoption name MultiPV value ${multipv}\nisready`, (l) => l === 'readyok', null, 15000);
      await this._until(`position fen ${fen}\ngo depth ${depth} movetime ${movetime}${searchmoves ? ` searchmoves ${searchmoves.join(' ')}` : ''}`, (l) => l.startsWith('bestmove'), (l) => {
        const m = l.match(/^info .*?depth (\d+) .*?multipv (\d+) score (cp|mate) (-?\d+).*? pv (.+)$/);
        if (!m || / (upperbound|lowerbound) /.test(l)) return;
        const pv = m[5].trim().split(/\s+/);
        lines.set(+m[2], { move: pv[0], depth: +m[1], cp: m[3] === 'cp' ? +m[4] : null, mate: m[3] === 'mate' ? +m[4] : null, pv });
      }, movetime + 20000);
      return [...lines.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  quit() {
    this.dead = true;
    try { this.worker.postMessage('quit'); } catch { /* already gone */ }
    this.worker.terminate();
    this._fail(new Error('The chess engine was closed.'));
  }
}
