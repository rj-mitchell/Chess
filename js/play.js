// Play the coach: a full game against the engine, set up for learning rather than winning.
// The coach warns about weak moves and offers a take-back, shows who is ahead, and owns up to its own slips.
import { Chess } from './vendor/chess.js';
import { Board, pieceSvg } from './board.js';
import { legalDests, showPosition } from './exercise.js';
import { Engine } from './engine.js';
import {
  LEVELS, JUDGE_DEPTH, WIDE_DEPTH, winPercent, advantageWords, judgeMove, findChance, pickReply, slipDue, pickSlip,
  slipLine, foundLine, chanceHint, retryNudge, playUci, seeded, tellLine, imbalance, materialWords,
} from './coach.js';
import { explainWeaker, explainIdea, LESSON_TITLES } from './explain.js';
import { gameReview } from './review.js';
import { masthead } from './views.js';
import { store } from './store.js';
import { h, append, sleep, plural, loadJson } from './util.js';

// Opening names: a general name is only announced once the game has left the book, so the coach does not
// call out "King's Pawn Game" a move before it becomes the Italian Game.
const GENERAL_OPENINGS = new Set(["King's Pawn Game", "Queen's Pawn Game", "King's Knight Opening", 'Zukertort Opening', 'Indian Defence']);
const OPENING_LESSONS = [[/^Italian Game/, 'italian-game'], [/^Queen's Gambit/, 'queens-gambit']];
const lessonLink = (id) => (id && LESSON_TITLES[id] ? h('p.lesson-pointer', 'There is a lesson on this: ', h('a', { href: `#lesson-${id}` }, LESSON_TITLES[id]), '.') : null);
const lessonAnchor = (id) => (id && LESSON_TITLES[id] ? h('a', { href: `#lesson-${id}` }, LESSON_TITLES[id]) : null);
const bookKey = (chess) => chess.fen().split(' ').slice(0, 2).join(' ');
/** "the Italian Game", but "Petrov's Defence" with no "the". */
const withArticle = (family) => (/^(?!King's|Queen's|Bishop's)\S+'s /.test(family) ? family : `the ${family}`);

const OTHER = { w: 'b', b: 'w' };

let leave = null;   // tidies up whichever screen is showing

export async function playView(root) {
  show(root);
  return () => { leave?.(); leave = null; };
}

/** Show the game in progress, or the set-up screen if there is none. */
function show(root) {
  leave?.();
  leave = store.game ? gameScreen(root, store.game) : setupScreen(root);
}

// ------------------------------------------------------------ choosing a game
function setupScreen(root) {
  const prefs = store.state.coach;
  let colour = prefs.colour || 'w';
  let level = LEVELS[prefs.level] ? prefs.level : 'steady';
  root.innerHTML = '';
  root.className = 'view play-setup';

  const group = (legend, name, options, current, onPick) => h('fieldset.choices',
    h('legend', legend),
    h(`div.choice-row${options.some((o) => o.blurb) ? '.stack' : ''}`, options.map((o) => h('label.choice',
      h('input', { type: 'radio', name, value: o.value, checked: o.value === current, onchange: () => onPick(o.value) }),
      h('span.choice-body', h('span.choice-name', o.name), o.blurb ? h('span.choice-blurb', o.blurb) : null)))));

  const c = store.state.coach;
  append(root,
    masthead('play'),
    h('header.page-head',
      h('h1', 'Play the coach'),
      h('p.lede', 'A full game against a coach that wants you to learn. It warns you when you slip and lets you take the move back. It also owns up when it makes a mistake of its own.')),
    h('form.setup', { onsubmit: (e) => { e.preventDefault(); begin(); } },
      group('You play', 'colour', [
        { value: 'w', name: 'White' }, { value: 'b', name: 'Black' }, { value: 'r', name: 'Surprise me' },
      ], colour, (v) => { colour = v; }),
      group('Coach strength', 'level', Object.values(LEVELS).map((l) => ({ value: l.key, name: l.name, blurb: l.blurb })), level, (v) => { level = v; }),
      h('div.setup-go', h('button.btn.primary', { type: 'submit' }, 'Start game')),
      c.played ? h('p.meta', `Games so far: ${c.played} played, ${c.won} won, ${c.drawn} drawn, ${c.lost} lost.`) : null),
    h('footer.foot', h('p', 'The coach uses the ', h('a', { href: 'https://stockfishchess.org/', target: '_blank', rel: 'noopener' }, 'Stockfish'), ' chess engine, which runs on your device. It needs a short download the first time.')),
  );

  function begin() {
    store.coachPrefs(colour, level);
    const side = colour === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : colour;
    store.saveGame(newGame(side, level));
    show(root);
  }
  return null;
}

export function newGame(colour, level, seed = Math.floor(Math.random() * 2 ** 31)) {
  return {
    v: 1, colour, level, seed, sans: [], flags: {}, notes: [], tags: [], sinceSlip: 99, slips: 0,
    counts: { warned: 0, takenBack: 0, playedOn: 0, chances: 0, chancesTaken: 0, hints: 0 },
  };
}

// ------------------------------------------------------------ the game
function gameScreen(root, saved) {
  root.innerHTML = '';
  root.className = 'view play coach-game';
  const level = LEVELS[saved.level] || LEVELS.steady;
  const boardEl = h('div');
  const barFill = h('div.evalbar-fill');
  const bar = h(`div.evalbar.me-${saved.colour}`, { role: 'img', 'aria-label': 'Level game' }, barFill, h('span.evalbar-mid', { 'aria-hidden': 'true' }));
  const advantage = h('p.advantage', 'Level game');
  const materialEl = h('p.material', { role: 'img', 'aria-label': 'Material is level' });
  const openingEl = h('p.opening', { hidden: true });
  const sayEl = h('div.coach-text');
  const bubble = h('div.coach-say', { role: 'status' }, h('span.coach-face', { html: pieceSvg('wn'), 'aria-hidden': 'true' }), sayEl);
  const moveList = h('ol.movelist.game-moves', { 'aria-label': 'Moves so far' });
  const actions = h('div.panel-actions');
  append(root,
    h('header.play-head',
      h('a.back', { href: '#home' }, h('span.back-arrow', { 'aria-hidden': 'true' }, '←'), 'Home'),
      h('div.play-title', 'Play the coach'),
      h('div.chip', level.name)),
    h('div.play-board', h('div.board-row', bar, h('div.board-holder', boardEl))),
    h('section.play-panel', h('div.panel-body', h('div.status', advantage, materialEl, openingEl), bubble, moveList), actions));

  const board = new Board(boardEl);
  board.setOrientation(saved.colour);
  const game = new CoachGame({ root, board, saved, level, ui: { bar, barFill, advantage, materialEl, openingEl, sayEl, bubble, moveList, actions } });
  game.start();
  return () => game.destroy();
}

class CoachGame {
  constructor({ root, board, saved, level, ui }) {
    this.root = root;
    this.board = board;
    this.g = saved;
    this.level = level;
    this.ui = ui;
    this.me = saved.colour;
    this.chess = new Chess();
    for (const san of saved.sans) this.chess.move(san);
    this.engine = null;
    this.cache = new Map();        // fen -> promise of engine lines
    this.seq = 0;                  // bumped whenever the position changes, to drop stale work
    this.dead = false;
    this.chance = null;            // { fen, chance, hint } while the coach has left something to win
    this.retry = null;             // verdict of the move just taken back
    this.better = null;            // { fen, line, ply, why, when } a better move to show for the player's last move
    this.hintLevel = 0;
    this.share = 50;
    this.book = null;              // position -> opening name, once it has loaded
    loadJson('data/openings.json').then((book) => { this.book = book; if (!this.dead) this.showOpening(); }).catch(() => {});
    board.onMove = (from, to, promotion) => this.guard(() => this.played(from + to + (promotion || '')));
  }

  destroy() {
    this.dead = true;
    this.seq++;
    this.engine?.quit();
  }

  // ---------------------------------------------------------- helpers
  get myTurn() { return this.chess.turn() === this.me; }
  get ply() { return this.g.sans.length; }
  rng(salt = 0) { return seeded(this.g.seed + this.ply * 7919 + salt * 104729); }
  save() { store.saveGame(this.g); }

  async guard(fn) {
    try { await fn(); } catch (err) {
      if (this.dead) return;
      console.error(err);
      this.board.setMovable(null);
      this.speak(['The coach could not start on this device, so this game cannot go on. The lessons and puzzles still work.'], 'bad');
      this.setActions([{ label: 'Back to the lessons', href: '#home', primary: true }]);
    }
  }

  analyse(fen) {
    if (!this.cache.has(fen)) {
      this.engine ||= new Engine();
      const p = this.engine.analyse(fen, { depth: JUDGE_DEPTH, multipv: 4, movetime: 3500 });
      p.catch(() => this.cache.delete(fen));
      this.cache.set(fen, p);
    }
    return this.cache.get(fen);
  }

  speak(paragraphs, tone = '') {
    const { sayEl, bubble } = this.ui;
    bubble.className = `coach-say ${tone}`.trim();
    sayEl.innerHTML = '';
    append(sayEl, paragraphs.filter(Boolean).map((t) => (typeof t === 'string' ? h('p', t) : t)));
  }

  thinking(text = 'Thinking') {
    this.speak([h('p.thinking', text, h('span.dots', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')))]);
  }

  setActions(list) {
    const { actions } = this.ui;
    actions.innerHTML = '';
    append(actions, list.filter(Boolean).map((a) => (a.href
      ? h(`a.btn${a.primary ? '.primary' : ''}`, { href: a.href }, a.label)
      : h(`button.btn${a.primary ? '.primary' : a.plain ? '' : '.quiet'}`, { type: 'button', disabled: !!a.disabled, onclick: () => this.guard(a.run) }, a.label))));
  }

  setShare(share) {
    this.share = Math.max(0, Math.min(100, share));
    const words = advantageWords(this.share);
    this.ui.barFill.style.height = `${Math.max(3, Math.min(97, this.share))}%`;
    this.ui.bar.setAttribute('aria-label', words);
    this.ui.advantage.textContent = words;
    this.ui.advantage.dataset.side = this.share >= 56 ? 'me' : this.share <= 44 ? 'coach' : 'level';
  }

  draw({ animate = true } = {}) {
    const last = this.chess.history({ verbose: true }).at(-1);
    showPosition(this.board, this.chess, { animate, lastMove: last });
    this.board.clearAnnotations();
    const { moveList } = this.ui;
    moveList.innerHTML = '';
    this.g.sans.forEach((san, i) => {
      const flag = this.g.flags[i];
      moveList.append(h(`li${i === this.g.sans.length - 1 ? '.on' : ''}`,
        i % 2 === 0 ? h('span.num', `${i / 2 + 1}.`) : null, san + (flag === 'blunder' ? '??' : flag === 'mistake' ? '?' : flag === 'slip' || flag === 'inaccuracy' ? '?!' : '')));
    });
    moveList.scrollTop = moveList.scrollHeight;
    this.showMaterial();
    this.showOpening();
  }

  /** The extra pieces each side has, and the balance in points. */
  showMaterial() {
    const el = this.ui.materialEl;
    const bal = imbalance(this.chess, this.me);
    const coach = OTHER[this.me];
    const icons = (colour, types) => types.map((t) => h('span.mat-piece', { html: pieceSvg(colour + t) }));
    el.innerHTML = '';
    el.setAttribute('aria-label', materialWords(bal));
    el.dataset.side = bal.points > 0 ? 'me' : bal.points < 0 ? 'coach' : 'level';
    append(el, h('span.mat-label', 'Material'));
    if (!bal.mine.length && !bal.theirs.length) { append(el, h('span.mat-net', 'level')); return; }
    if (bal.mine.length) append(el, h('span.mat-side', 'You', icons(this.me, bal.mine)));
    if (bal.theirs.length) append(el, h('span.mat-side', 'Coach', icons(coach, bal.theirs)));
    append(el, h('span.mat-net', bal.points > 0 ? `+${bal.points} to you` : bal.points < 0 ? `+${-bal.points} to me` : 'level'));
  }

  /** The name of the opening: the last named position the game has passed through. */
  openingName() {
    if (!this.book) return null;
    if (this.openingAt?.ply === this.ply) return this.openingAt;
    const c = new Chess();
    let name = null, inBook = false;
    for (const san of this.g.sans.slice(0, 40)) {
      c.move(san);
      const found = this.book[bookKey(c)];
      inBook = !!found;
      if (found) name = found;
    }
    this.openingAt = { ply: this.ply, name, inBook: inBook && this.ply <= 40 };
    return this.openingAt;
  }

  showOpening() {
    const el = this.ui.openingEl;
    const name = this.openingName()?.name;
    el.hidden = !name;
    // the full name can run to four parts: the opening and its first variation are plenty
    el.textContent = name ? `Opening: ${name.split(',')[0].replace(/: Normal Variation$/, '')}` : '';
  }

  /** A sentence naming the opening, the first time each name comes up. */
  openingNote() {
    const at = this.openingName();
    if (!at?.name || this.ply < 4) return null;
    const family = at.name.split(':')[0];
    if (this.g.openingSaid === family || (GENERAL_OPENINGS.has(family) && at.inBook)) return null;
    this.g.openingSaid = family;
    this.save();
    const lesson = OPENING_LESSONS.find(([re]) => re.test(at.name));
    return h('p', `This opening is called ${withArticle(family)}.`, lesson ? [' ', h('a', { href: `#lesson-${lesson[1]}` }, 'There is a lesson on it.')] : null);
  }

  /** How the game ended, or null. */
  ended() {
    const c = this.chess;
    if (c.isCheckmate()) return { type: 'mate', winner: OTHER[c.turn()] };
    if (c.isStalemate()) return { type: 'stalemate' };
    if (c.isInsufficientMaterial()) return { type: 'material' };
    if (c.isThreefoldRepetition()) return { type: 'repetition' };
    if (c.isDraw()) return { type: 'fifty' };
    return null;
  }

  // ---------------------------------------------------------- flow
  start() {
    this.draw({ animate: false });
    this.setShare(50);
    this.guard(async () => {
      if (this.ended()) { this.finish(); return; }
      if (this.myTurn) {
        this.yourTurn([this.ply ? 'Here is your game. It is your move.' : 'You are White, so you start. I will tell you if you slip.']);
        const seq = this.seq;
        const lines = await this.analyse(this.chess.fen());
        if (seq === this.seq && !this.dead) this.setShare(winPercent(lines[0]));
      } else {
        this.thinking(this.ply ? 'Thinking' : 'You are Black, so I start. Thinking');
        this.setActions([]);
        const lines = await this.analyse(this.chess.fen());
        if (this.dead) return;
        this.setShare(100 - winPercent(lines[0]));
        await this.coachMove(lines, {});
      }
    });
  }

  yourTurn(text, tone = '') {
    if (text) this.speak(text, tone);
    this.hintLevel = 0;
    this.board.setMovable(legalDests(this.chess));
    const canUndo = this.ply >= 2;
    const better = this.better?.when === this.ply ? this.better : null;
    this.setActions([
      { label: 'Take back', run: () => this.undoLast(), disabled: !canUndo },
      { label: 'Hint', run: () => this.hint() },
      better ? { label: 'Show a better move', run: () => this.showBetter(better) } : null,
      { label: 'New game', run: () => this.askNewGame() },
    ]);
  }

  async played(uci) {
    const fenBefore = this.chess.fen();
    const mv = playUci(this.chess, uci);
    if (!mv) { this.draw(); return; }
    const seq = ++this.seq;
    this.board.setMovable(null);
    this.g.sans.push(mv.san);
    this.draw();
    this.save();
    this.setActions([]);
    const over = this.ended();
    if (over?.type === 'mate') { this.finish(); return; }
    this.thinking();
    const before = await this.analyse(fenBefore);
    const after = over ? [] : await this.analyse(this.chess.fen());
    if (seq !== this.seq || this.dead) return;
    const verdict = judgeMove(fenBefore, uci, before, after, over?.type || null);
    if (verdict.share != null) this.setShare(verdict.share);

    // A move that loses nothing at once but makes the position worse: look on the board for the reasons.
    if (verdict.kind === 'weaker' && !over) verdict.reasons = explainWeaker(fenBefore, uci, before, after);
    const better = {
      fen: fenBefore, ply: this.ply - 1, bestUci: verdict.bestUci, pv: before[0].pv,
      line: verdict.better.length ? verdict.better : [verdict.bestUci],
      why: verdict.betterWhy, end: verdict.betterEnd, points: verdict.reasons?.points || [], lesson: verdict.reasons?.lesson || null,
      threats: verdict.kind === 'weaker', when: this.ply + 1,
    };

    const chance = this.chance?.fen === fenBefore ? this.chance.chance : null;
    let notes = [];
    const stop = verdict.grade === 'slip' || verdict.grade === 'mistake' || verdict.grade === 'blunder';
    this.better = null;
    if (chance && verdict.drop < 7 && !stop) { this.g.counts.chancesTaken++; notes = [foundLine(this.g.counts.chancesTaken)]; }
    else if (verdict.grade === 'inaccuracy') {
      // a small slip: say why, name the better move, and let the game go on
      const r = verdict.reasons;
      notes = r ? [r.why[0] || (r.special ? null : 'That is not quite the best.'), r.better.join(' ')] : [verdict.text];
      const i = this.ply - 1;
      this.g.flags[i] = 'inaccuracy';
      this.tag(i, verdict);
      (this.g.notes ||= []).push({ move: `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${this.g.sans[i]}`, text: notes.join(' '), back: false });
      this.better = better;
    }

    // A warned move may be taken back, so a chance on the board stays open until the move stands.
    if (stop) { this.warn(verdict, fenBefore, after, over, better); return; }
    this.chance = null;
    this.retry = null;
    if (over) { this.finish(); return; }
    await this.coachMove(after, { notes });
  }

  /** Keep what kind of slip a move was, for the rundown at the end. Games saved before this have no list. */
  tag(ply, verdict) {
    if (this.g.tags) this.g.tags.push({ ply, kind: verdict.kind, fault: verdict.reasons?.fault || null });
  }

  /** What went well and what to work on, counted from the moves of the game. */
  rundown() {
    const review = gameReview(this.g.sans, this.me, { tags: this.g.tags || null, counts: this.g.counts });
    if (!review || (!review.good.length && !review.work.length)) return null;
    const items = (bag) => h('ul', bag.map((x) => h('li', x.text, lessonAnchor(x.lesson) ? [' Lesson: ', lessonAnchor(x.lesson), '.'] : null)));
    return h('div.game-rundown',
      review.good.length ? [h('p.recap-title.went-well', 'What you did well'), items(review.good)] : null,
      review.work.length ? [h('p.recap-title.work-on', 'What to work on'), items(review.work)] : null);
  }

  warn(verdict, fenBefore, after, over, better) {
    const i = this.ply - 1;
    const r = verdict.reasons;
    this.g.flags[i] = verdict.grade;
    this.g.counts.warned++;
    this.tag(i, verdict);
    const label = `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${this.g.sans[i]}`;
    (this.g.notes ||= []).push({ move: label, text: r?.why[0] || r?.allows || verdict.text, back: false });
    this.save();
    this.draw();
    const canShowWhy = ['hangs', 'mated', 'attack'].includes(verdict.kind) && verdict.refutation.length > 0;
    const seen = { why: false, better: false };
    const watch = async (which) => {
      this.setActions([]);
      const seq = this.seq;
      let said;
      if (which === 'why') {
        // each move of the line is put into words as it is played
        const told = verdict.refutationTold || tellLine(this.chess.fen(), verdict.refutation, this.me);
        await this.playLine(this.chess.fen(), verdict.refutation, this.ply, told);
        said = [...told, verdict.refutationEnd, 'Do you want to take your move back?'];
      } else {
        said = await this.tellBetter(better);
        if (said) said.push('Do you want to take your move back and play it?');
      }
      if (seq !== this.seq || this.dead || !said) return;
      seen[which] = true;
      this.draw();
      this.speak(said, 'warn');
      offer();
    };
    const offer = () => {
      this.setActions([
        { label: 'Take it back', primary: true, run: () => this.takeBack(verdict, fenBefore) },
        canShowWhy && !seen.why ? { label: 'Show me why', plain: true, run: () => watch('why') } : null,
        !seen.better ? { label: 'Show a better move', plain: true, run: () => watch('better') } : null,
        { label: over ? 'Accept the draw' : 'Play on', plain: true, run: async () => {
          this.g.counts.playedOn++;
          this.chance = null;
          this.retry = null;
          this.save();
          if (over) { this.finish(); return; }
          await this.coachMove(after, { strict: true });
        } },
      ]);
    };
    const quiet = verdict.kind === 'weaker';
    const head = verdict.grade === 'slip' || (quiet && verdict.grade === 'mistake') ? 'Hold on.'
      : ['missed-win', 'missed-mate', 'draw', 'weaker'].includes(verdict.kind) ? 'Wait.'
      : verdict.grade === 'blunder' ? 'Wait. That is a serious mistake.' : 'Wait. That is a mistake.';
    // for a quiet mistake: what is wrong with the move, what it lets the coach do, and where to read more
    const reasons = quiet && r ? [...r.why, r.allows, r.why.length ? lessonLink(r.lesson) : null] : [];
    // when one move stood out, the point is the move that was missed, not the one that was played
    const main = quiet && r?.special ? 'There was a much stronger move here.' : verdict.text;
    this.speak([h('p.coach-head', head), main, ...reasons, quiet && r?.special ? 'Do you want to take it back and look for it?' : 'Do you want to take it back?'], 'warn');
    offer();
  }

  /** Ask the engine something outside the usual one look at each position. */
  probe(fen, opts) {
    this.engine ||= new Engine();
    return this.engine.analyse(fen, opts);
  }

  /**
   * Play the better move on the board and say what it does. A line that wins something is told move by move.
   * For a single move, the engine is asked what lies behind it: a sacrifice is followed until it pays off,
   * and a quiet move is checked for a threat. Returns the paragraphs to show, or null if the game moved on.
   */
  async tellBetter(b) {
    const seq = this.seq;
    if (b.line.length > 1) {
      const told = tellLine(b.fen, b.line, this.me);
      await this.playLine(b.fen, b.line, b.ply, ['Here is what you could have played.', ...told]);
      return [...told, b.end];
    }
    this.thinking('Working out the idea');
    let idea = null;
    try { idea = await explainIdea(b.fen, b.bestUci, b.pv, this.me, (fen, opts) => this.probe(fen, opts), { threats: b.threats }); } catch (err) { console.warn(err); }
    if (seq !== this.seq || this.dead) return null;
    if (idea && idea.line.length > 1) {
      await this.playLine(b.fen, idea.line, b.ply, [idea.intro, ...idea.told]);
      return [...idea.told, ...idea.end];
    }
    const text = await this.playLine(b.fen, b.line, b.ply, ['Watch the board.']);
    const points = b.points.length ? b.points : [b.why];
    return [`A better move was ${text}.`, ...points, ...(idea ? idea.end : []), b.points.length ? lessonLink(b.lesson) : null];
  }

  /** After a move the coach only remarked on: show the better move, then carry on. */
  async showBetter(better) {
    this.board.setMovable(null);
    this.setActions([]);
    const seq = this.seq;
    const said = await this.tellBetter(better);
    if (seq !== this.seq || this.dead || !said) return;
    this.better = null;
    this.draw();
    const open = this.chance?.fen === this.chess.fen();
    this.yourTurn([...said, 'Tap Take back if you want to try it. If not, it is your move.',
      open ? 'And do not forget: I have left you a chance here.' : null], open ? 'chance' : '');
  }

  takeBack(verdict, fenBefore) {
    this.seq++;
    delete this.g.flags[this.ply - 1];
    this.chess.undo();
    this.g.sans.pop();
    this.g.counts.takenBack++;
    if (this.g.notes?.length) this.g.notes.at(-1).back = true;
    this.retry = verdict;
    this.save();
    this.draw();
    this.guard(async () => {
      const lines = await this.analyse(fenBefore);
      if (this.chess.fen() === fenBefore && !this.dead) this.setShare(winPercent(lines[0]));
    });
    this.yourTurn([retryNudge(verdict.kind)]);
  }

  /** Undo the player's last move and the coach's reply to it. */
  undoLast() {
    if (!this.myTurn || this.ply < 2) return;
    this.seq++;
    for (let i = 0; i < 2; i++) { delete this.g.flags[this.ply - 1]; this.chess.undo(); this.g.sans.pop(); }
    this.chance = null;
    this.retry = null;
    this.better = null;
    this.save();
    this.draw();
    const fen = this.chess.fen();
    this.guard(async () => {
      const lines = await this.analyse(fen);
      if (this.chess.fen() === fen && !this.dead) this.setShare(winPercent(lines[0]));
    });
    this.yourTurn(['Back one move. Try something else.']);
  }

  async coachMove(lines, { strict = false, notes = [] }) {
    const seq = this.seq;
    const fen = this.chess.fen();
    const started = Date.now();
    this.thinking();
    this.setActions([]);
    this.board.setMovable(null);
    let move = null, slipped = false;
    const forced = this.g.debug?.slip;
    if (!strict && (forced || slipDue({ ply: this.ply, sinceSlip: this.g.sinceSlip, cp: lines[0].cp }, this.level, this.rng(1)))) {
      this.engine ||= new Engine();
      const wide = await this.engine.analyse(fen, { depth: WIDE_DEPTH, multipv: 30, movetime: 3500 });
      if (seq !== this.seq || this.dead) return;
      move = pickSlip(fen, wide, forced ? { loss: [150, 900] } : this.level, this.rng(2));
      slipped = !!move;
      if (forced && slipped) delete this.g.debug;
    }
    move ||= pickReply(lines, this.level, { ply: this.ply, random: this.rng(3), strict });
    await sleep(Math.max(0, 600 - (Date.now() - started)));
    if (seq !== this.seq || this.dead) return;
    const mv = playUci(this.chess, move) || playUci(this.chess, lines[0].move);
    this.g.sans.push(mv.san);
    this.g.sinceSlip = slipped ? 0 : this.g.sinceSlip + 1;
    if (slipped) this.g.slips++;
    this.save();
    this.draw();
    const mine = ++this.seq;
    if (this.ended()) { this.finish(); return; }
    this.yourTurn([...notes, this.openingNote(), 'Your move.']);

    // Now look at the new position: update the bar, and say so if there is something to win.
    const shareBefore = 100 - winPercent(lines[0]);
    const now = await this.analyse(this.chess.fen());
    if (mine !== this.seq || this.dead) return;
    this.setShare(winPercent(now[0]));
    const chance = findChance(this.chess.fen(), now, shareBefore, move === lines[0].move ? 18 : 10);
    if (!chance) return;
    this.chance = { fen: this.chess.fen(), chance };
    this.g.counts.chances++;
    this.save();
    this.speak([...notes, slipLine(this.g.counts.chances - 1, chance.kind)], 'chance');
  }

  async hint() {
    if (!this.myTurn) return;
    const fen = this.chess.fen();
    const lines = await this.analyse(fen);
    if (this.chess.fen() !== fen || this.dead) return;
    const best = lines[0].move;
    const chance = this.chance?.fen === fen ? this.chance.chance : null;
    this.hintLevel++;
    if (this.hintLevel === 1) { this.g.counts.hints++; this.save(); }
    const step = chance ? this.hintLevel : this.hintLevel + 1;
    if (step === 1) { this.speak([chanceHint(chance), 'Tap Hint again if you want more help.'], 'chance'); return; }
    if (step === 2) {
      this.board.setMarks([`${best.slice(0, 2)}:green`]);
      this.speak(['This piece makes the best move.']);
      return;
    }
    this.board.setMarks([]);
    this.board.setArrows([`${best.slice(0, 4)}:green`]);
    this.speak(['Follow the arrow. Can you see why it is the best move?']);
  }

  /**
   * Play a line on the board with arrows, then hand back its moves as text. Does not change the game.
   * `words` are shown as it goes: any extra ones first, then one more with each move.
   */
  async playLine(fen, ucis, firstPly, words = []) {
    const lead = Math.max(0, words.length - ucis.length);
    this.speak(words.slice(0, lead).length ? words.slice(0, lead) : ['Watch the board.']);
    const seq = this.seq;
    const c = new Chess(fen);
    const parts = [];
    this.board.setPosition(fen);
    this.board.setLastMove(null);
    this.board.clearAnnotations();
    await sleep(500);
    for (let i = 0; i < ucis.length; i++) {
      if (seq !== this.seq || this.dead) return '';
      const colour = c.turn();
      if (words.length > lead + i) this.speak(words.slice(0, lead + i + 1));
      this.board.setArrows([`${ucis[i].slice(0, 4)}:${colour === this.me ? 'green' : 'red'}`]);
      await sleep(900);
      const mv = playUci(c, ucis[i]);
      if (!mv) break;
      const ply = firstPly + i;
      parts.push(`${ply % 2 === 0 ? `${ply / 2 + 1}.` : i === 0 ? `${(ply - 1) / 2 + 1}...` : ''}${mv.san}`);
      this.board.setArrows([]);
      showPosition(this.board, c, { lastMove: mv });
      await sleep(800);
    }
    await sleep(700);
    return parts.join(' ');
  }

  askNewGame() {
    const keepText = this.ui.sayEl.innerHTML, keepTone = this.ui.bubble.className;
    this.board.setMovable(null);
    this.speak(['Give up this game and start a new one?']);
    this.setActions([
      { label: 'Yes, new game', primary: true, run: () => {
        const rundown = this.rundown();
        store.clearGame();
        if (!rundown) { show(this.root); return; }
        // a game given up half way still has something to teach
        this.speak([h('p.coach-head', 'Before you go, here is how that game went.'), rundown]);
        this.setActions([{ label: 'New game', primary: true, run: () => show(this.root) }, { label: 'Back to the lessons', href: '#home' }]);
      } },
      { label: 'Keep playing', plain: true, run: () => { this.ui.sayEl.innerHTML = keepText; this.ui.bubble.className = keepTone; this.yourTurn(null); } },
    ]);
  }

  finish() {
    const end = this.ended();
    this.board.setMovable(null);
    this.draw();
    const moves = Math.ceil(this.ply / 2);
    let result, head, text;
    if (end.type === 'mate') {
      const won = end.winner === this.me;
      result = won ? 'won' : 'lost';
      head = won ? 'Checkmate. You beat me!' : 'Checkmate. I win this one.';
      text = won ? `Well played. That took ${plural(moves, 'move')}.` : 'Have another go. Every game teaches you something.';
      this.setShare(won ? 100 : 0);
    } else {
      result = 'drawn';
      head = 'It is a draw.';
      text = { stalemate: 'Stalemate: the side to move is not in check but has no legal move.', material: 'Neither side has enough pieces left to give checkmate.', repetition: 'The same position came up three times.', fifty: 'Fifty moves went by with no capture and no pawn move.' }[end.type];
      this.setShare(50);
    }
    const n = this.g.counts;
    const rundown = this.rundown();
    const summary = h('ul.game-summary',
      h('li', n.warned ? `I warned you about ${plural(n.warned, 'mistake')}. You took ${n.takenBack} back.` : 'I did not have to warn you about a single mistake.'),
      n.chances && !rundown?.textContent.includes('I slipped') ? h('li', `I left you ${plural(n.chances, 'chance')}. You took ${n.chancesTaken}.`) : null,
      n.hints ? h('li', `You asked for a hint on ${plural(n.hints, 'move')}.`) : null);
    const notes = (this.g.notes || []).slice(-6);
    const recap = notes.length ? h('div.game-recap',
      h('p.recap-title', 'Moves to remember'),
      h('ul', notes.map((x) => h('li', h('strong', x.move), ` ${x.text}`, x.back ? h('span.recap-back', ' You took it back.') : null))),
      h('p', 'Most slips come from not looking at what the other side can do. ', h('a', { href: '#lesson-checks-captures-threats' }, 'Look before you move'), ' is the lesson for that.')) : null;
    const verdictWords = result === 'won' ? 'You won' : result === 'lost' ? 'I won' : 'Draw';
    this.ui.advantage.textContent = verdictWords;
    this.ui.bar.setAttribute('aria-label', verdictWords);
    store.finishGame(result);
    this.speak([h('p.coach-head', head), text, rundown, summary, recap], result === 'won' ? 'good' : '');
    this.setActions([
      { label: 'Play again', primary: true, run: () => show(this.root) },
      { label: 'Back to the lessons', href: '#home' },
    ]);
  }
}
