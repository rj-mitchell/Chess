// Puzzle trainer: themed practice, the review pile, and the warm-up on the home screen.
import { Board } from './board.js';
import { Exercise, puzzleToExercise } from './exercise.js';
import { store } from './store.js';
import { h, append, say, loadJson, hashString, today, plural } from './util.js';

/**
 * Choose the next puzzle: unsolved, not just seen, and close to the player's level
 * (aimed a little below their rating so that most attempts succeed).
 */
export function pickPuzzle(list, rating, solved = new Set(), recent = new Set(), random = Math.random) {
  let pool = list.filter((p) => !solved.has(p[0]) && !recent.has(p[0]));
  if (!pool.length) pool = list.filter((p) => !recent.has(p[0]));
  if (!pool.length) pool = list;
  if (!pool.length) return null;
  const target = rating - 40;
  let near = pool.filter((p) => Math.abs(p[3] - target) <= 110);
  if (near.length < 6) near = pool.slice().sort((a, b) => Math.abs(a[3] - target) - Math.abs(b[3] - target)).slice(0, 10);
  return near[Math.floor(random() * near.length)];
}

/** The warm-up puzzle is the same all day: an easier one from the mixed set. */
export function warmupPuzzle(mixed, date = today()) {
  const easy = mixed.filter((p) => p[3] >= 700 && p[3] <= 1100);
  const pool = easy.length ? easy : mixed;
  return pool[hashString(date) % pool.length];
}

/**
 * Run one puzzle on a board.
 * events: onResult(solved) fires once, as soon as the attempt is decided (first mistake, help, or success);
 *         onDone() fires when the solution is on the board.
 */
export function runPuzzle({ board, status, feedback, hintBtn, showBtn, puzzle, onResult, onDone }) {
  let decided = false;
  const decide = (solved) => { if (!decided) { decided = true; onResult?.(solved); } };
  const fb = (kind, text) => { feedback.hidden = !text; feedback.className = `feedback ${kind}`; feedback.textContent = text || ''; };
  fb('', '');
  board.root.dataset.puzzle = puzzle[0];
  hintBtn.hidden = false; showBtn.hidden = true;
  const ex = new Exercise(board, puzzleToExercise(puzzle), {
    onReady(colour) {
      status.innerHTML = '';
      status.append(h(`span.turn.turn-${colour}`, { 'aria-hidden': 'true' }), `${colour === 'w' ? 'White' : 'Black'} to move. Find the best move.`);
    },
    onCorrect(finished) { if (!finished) fb('good', 'Yes. Keep going.'); },
    onWrong(san) {
      decide(false);
      showBtn.hidden = false;
      fb('bad', `${san} is not the best move. Take another look.`);
      say('Not the best move');
    },
    onSolved() {
      hintBtn.hidden = true; showBtn.hidden = true;
      decide(ex.clean);
      fb('good', ex.clean ? 'Solved.' : ex.mistakes ? 'Solved on a second look.' : 'That is the solution.');
      say('Puzzle solved');
      onDone?.(ex.clean);
    },
  });
  status.textContent = 'Watch the last move…';
  hintBtn.onclick = () => {
    const level = ex.hint();
    if (!level) return;
    decide(false);
    showBtn.hidden = false;
    fb('info', level === 1 ? 'This piece makes the move.' : 'Follow the arrow.');
    if (level >= 2) hintBtn.hidden = true;
  };
  showBtn.onclick = () => { decide(false); hintBtn.hidden = true; showBtn.hidden = true; fb('', ''); ex.reveal(); };
  ex.start();
  return ex;
}

function shell(root, { backHref, backLabel, title, chip }) {
  root.innerHTML = '';
  root.className = 'view play puzzle';
  const chipEl = h('div.chip', chip || '');
  const head = h('header.play-head',
    h('a.back', { href: backHref }, h('span.back-arrow', { 'aria-hidden': 'true' }, '←'), backLabel),
    h('div.play-title', title), chipEl);
  const boardEl = h('div');
  const status = h('p.task');
  const feedback = h('div.feedback', { role: 'status', hidden: true });
  const result = h('div.result', { hidden: true });
  const body = h('div.panel-body', status, feedback, result);
  const hintBtn = h('button.btn.quiet', { type: 'button' }, 'Hint');
  const showBtn = h('button.btn.quiet', { type: 'button', hidden: true }, 'Show answer');
  const nextBtn = h('button.btn.primary', { type: 'button', disabled: true }, 'Next puzzle');
  const actions = h('div.panel-actions', hintBtn, showBtn, nextBtn);
  append(root, head, h('div.play-board', boardEl), h('section.play-panel', body, actions));
  return { board: new Board(boardEl), status, feedback, result, hintBtn, showBtn, nextBtn, chipEl, body, actions };
}

function lichessLink(id) {
  return h('a', { href: `https://lichess.org/training/${id}`, target: '_blank', rel: 'noopener' }, `Lichess puzzle ${id}`);
}

export async function practiceView(root, key) {
  const index = await loadJson('data/puzzles/index.json');
  const theme = key === 'mixed' ? index.mixed : index.themes.find((t) => t.key === key);
  if (!theme) throw new Error('No such puzzle set.');
  const list = await loadJson(`data/puzzles/${key}.json`);
  const ui = shell(root, { backHref: '#practice', backLabel: 'Practice', title: theme.name });
  const recent = new Set();
  const session = { tried: 0, solved: 0 };
  let ex = null;

  const drawChip = () => { ui.chipEl.textContent = `Rating ${store.state.rating}`; };

  function next() {
    ex?.destroy();
    const solved = new Set(store.theme(key).ids);
    const puzzle = pickPuzzle(list, store.state.rating, solved, recent);
    recent.add(puzzle[0]);
    if (recent.size > Math.min(30, list.length - 1)) recent.delete(recent.values().next().value);
    ui.result.hidden = true;
    ui.nextBtn.disabled = true;
    drawChip();
    let change = null;
    ex = runPuzzle({
      ...ui, puzzle,
      onResult(ok) {
        session.tried++; if (ok) session.solved++;
        change = store.puzzleResult({ puzzle, theme: key, solved: ok });
        drawChip();
      },
      onDone(clean) {
        const diff = change.after - change.before;
        ui.result.hidden = false;
        ui.result.innerHTML = '';
        ui.result.append(
          h('p.rating-change', h(`strong.${diff >= 0 ? 'up' : 'down'}`, `${diff >= 0 ? '+' : '−'}${Math.abs(diff)}`), ` Your rating is now ${change.after}.`),
          h('p.meta', `This puzzle is rated ${puzzle[3]}. `, clean ? null : 'It will come back in your review pile. ', `${session.solved} of ${session.tried} solved this session.`),
          h('p.meta', 'From a real game: ', lichessLink(puzzle[0]), '.'),
        );
        ui.nextBtn.disabled = false;
        ui.nextBtn.focus({ preventScroll: true });
      },
    });
  }
  ui.nextBtn.onclick = next;
  next();
  return () => ex?.destroy();
}

export async function reviewView(root) {
  const queue = store.dueReviews();
  const ui = shell(root, { backHref: '#home', backLabel: 'Home', title: 'Review' });
  let ex = null, i = 0, solvedCount = 0;

  function finished() {
    ex?.destroy();
    root.className = 'view finish';
    root.innerHTML = '';
    const wait = store.nextReviewInDays();
    append(root, 
      h('header.play-head', h('a.back', { href: '#home' }, h('span.back-arrow', { 'aria-hidden': 'true' }, '←'), 'Home')),
      h('section.finish-card',
        h('p.eyebrow', 'Review'),
        h('h1', queue.length ? 'Review done' : 'Nothing to review today'),
        h('p.score', queue.length
          ? [h('strong', `${solvedCount} of ${queue.length}`), ' solved. Missed ones come back tomorrow; solved ones come back later, until you know them.']
          : wait == null ? 'Puzzles you miss in practice are saved here and come back a day later.' : `Your next review puzzle is due ${wait <= 1 ? 'tomorrow' : `in ${wait} days`}.`),
        h('div.finish-actions', h('a.btn.primary', { href: '#practice' }, 'Practise puzzles'), h('a.btn', { href: '#home' }, 'Home')),
      ),
    );
  }

  function next() {
    ex?.destroy();
    if (i >= queue.length) { finished(); return; }
    const card = queue[i++];
    const puzzle = [card.id, card.fen, card.moves, card.rating];
    ui.chipEl.textContent = `${i} of ${queue.length}`;
    ui.result.hidden = true;
    ui.nextBtn.disabled = true;
    ui.nextBtn.textContent = i >= queue.length ? 'Finish review' : 'Next puzzle';
    ex = runPuzzle({
      ...ui, puzzle,
      onResult(ok) { if (ok) solvedCount++; store.reviewResult(card.id, ok); },
      onDone(clean) {
        ui.result.hidden = false;
        ui.result.innerHTML = '';
        ui.result.append(h('p.meta', clean ? 'Solved from memory. It will come back after a longer gap.' : 'This one comes back tomorrow.'), h('p.meta', 'From a real game: ', lichessLink(card.id), '.'));
        ui.nextBtn.disabled = false;
        ui.nextBtn.focus({ preventScroll: true });
      },
    });
  }
  ui.nextBtn.onclick = next;
  if (!queue.length) finished(); else next();
  return () => ex?.destroy();
}

/** The warm-up card on the home screen. Returns a cleanup function. */
export async function mountWarmup(card) {
  const mixed = await loadJson('data/puzzles/mixed.json');
  const puzzle = warmupPuzzle(mixed);
  const boardEl = h('div');
  const status = h('p.task');
  const feedback = h('div.feedback', { role: 'status', hidden: true });
  const hintBtn = h('button.btn.quiet', { type: 'button' }, 'Hint');
  const showBtn = h('button.btn.quiet', { type: 'button', hidden: true }, 'Show answer');
  const more = h('a.btn.primary', { href: '#practice-mixed', hidden: !store.warmupDone() }, 'More puzzles');
  const side = h('div.warmup-side',
    h('p.eyebrow', 'Warm-up'),
    h('h2', store.warmupDone() ? 'Solved for today' : "Today's puzzle"),
    status, feedback, h('div.panel-actions', hintBtn, showBtn, more));
  card.innerHTML = '';
  card.append(h('div.warmup-board', boardEl), side);
  const board = new Board(boardEl);
  const ex = runPuzzle({
    board, status, feedback, hintBtn, showBtn, puzzle,
    onResult(ok) { if (!store.warmupDone()) { store.puzzleResult({ puzzle, theme: 'mixed', solved: ok, rated: false }); } },
    onDone() {
      store.setWarmup(true);
      side.querySelector('h2').textContent = 'Solved for today';
      more.hidden = false;
    },
  });
  return () => ex.destroy();
}
