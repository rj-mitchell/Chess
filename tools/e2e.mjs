#!/usr/bin/env node
// Browser test: plays through a lesson and some puzzles like a learner would.
// Needs Playwright with Chromium available to `require` (not a project dependency).
//
//   node tools/e2e.mjs            phone-sized viewport
//   node tools/e2e.mjs --desktop  desktop viewport, moves made by dragging
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8791;
const BASE = `http://localhost:${PORT}/`;
const desktop = process.argv.includes('--desktop');
const lessonId = process.argv.find((a) => a.startsWith('--lesson='))?.slice(9) || 'forks';
const json = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

const server = spawn(process.execPath, [join(ROOT, 'tools', 'serve.mjs'), String(PORT)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: desktop ? { width: 1280, height: 800 } : { width: 390, height: 844 }, hasTouch: !desktop });
const page = await context.newPage();
const problems = [];
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
page.on('requestfailed', (r) => { if (!r.url().includes('fonts.g')) problems.push(`request failed: ${r.url()}`); });

let checks = 0;
function ok(cond, what) { checks++; if (!cond) { problems.push(`FAILED: ${what}`); console.log(`  ✗ ${what}`); } else console.log(`  ✓ ${what}`); }

const BOARD = '.play-board .board';
async function point(square, sel = BOARD) {
  const el = page.locator(sel);
  const box = await el.boundingBox();
  const o = await el.getAttribute('data-orientation');
  const f = 'abcdefgh'.indexOf(square[0]), r = +square[1] - 1;
  const x = o === 'w' ? f : 7 - f, y = o === 'w' ? 7 - r : r;
  return { x: box.x + (x + 0.5) * box.width / 8, y: box.y + (y + 0.5) * box.height / 8 };
}
async function tap(square, sel) { const p = await point(square, sel); await page.mouse.click(p.x, p.y); }
async function playMove(mv, sel) {
  if (desktop) {
    const a = await point(mv.from, sel), b = await point(mv.to, sel);
    await page.mouse.move(a.x, a.y); await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
  } else { await tap(mv.from, sel); await page.waitForTimeout(60); await tap(mv.to, sel); }
  if (mv.promotion) await page.locator(`.board-promo [data-piece="${mv.promotion}"]`).click();
}
/** Play the learner's moves of a SAN line, waiting for the opponent's replies. */
async function solveLine(fen, line, sel) {
  const chess = new Chess(fen);
  for (let i = 0; i < line.length; i++) {
    const san = Array.isArray(line[i]) ? line[i][0] : line[i];
    const mv = chess.move(san);
    if (i % 2 === 0) { await playMove(mv, sel); await page.waitForTimeout(i < line.length - 1 ? 1100 : 300); }
  }
}
const store = () => page.evaluate(() => JSON.parse(localStorage.getItem('knight-school.v1') || '{}'));

try {
  // ---------------------------------------------------------------- home
  console.log('Home');
  await page.goto(BASE);
  await page.waitForSelector('.hero');
  ok(await page.locator('.track-card').count() === 4, 'four lesson tracks listed');
  ok((await page.locator('a.hero').getAttribute('href'))?.startsWith('#lesson-'), 'the next lesson is the first thing on the home page');
  ok(await page.locator('.board').count() === 0, 'no puzzle on the home page');
  await page.goto(`${BASE}#practice`);
  await page.waitForSelector('.warmup .board .piece');
  ok(await page.locator('.warmup .piece').count() > 3, "today's puzzle is on the Puzzles page");

  // ---------------------------------------------------------------- a whole lesson
  const lesson = json(`data/lessons/${lessonId}.json`);
  console.log(`Lesson: ${lesson.title}`);
  await page.goto(`${BASE}#lesson-${lessonId}`);
  await page.waitForSelector('.intro-card');
  const partNames = lesson.steps.filter((s) => s.part).map((s) => s.part);
  ok((await page.locator('.parts-list li').allTextContents()).join('|') === partNames.join('|'), `opening page lists the ${partNames.length} parts`);
  ok((await page.locator('.intro-card .prose').textContent()).includes(lesson.intro.slice(0, 30)), 'opening page shows the introduction');
  await page.getByRole('button', { name: 'Start lesson' }).click();
  await page.waitForSelector(`${BOARD} .piece`);
  const lastMoveStep = lesson.steps.map((s) => s.type).lastIndexOf('move');
  const next = page.locator('.panel-actions .btn.primary');
  let triedWrongMove = false, triedWrongChoice = false, triedWrongSquare = false;
  for (const [i, step] of lesson.steps.entries()) {
    await page.waitForFunction((n) => document.querySelector('.step-no')?.textContent.startsWith(`Step ${n} `), i + 1);
    if (step.part) ok((await page.locator('.part-name').textContent()).includes(step.part), `step ${i + 1}: part heading "${step.part}"`);
    if (step.type === 'watch') {
      for (let k = 0; k < step.moves.length; k++) { await next.click(); await page.waitForTimeout(40); }
      ok(await next.textContent() !== 'Next move', `step ${i + 1} watch: all ${step.moves.length} moves played`);
    } else if (step.type === 'move') {
      ok(await next.isDisabled(), `step ${i + 1} move: cannot continue before solving`);
      await page.waitForTimeout(350);
      const wrongSan = Object.keys(step.wrong || {})[0];
      if (wrongSan && !triedWrongMove) {
        triedWrongMove = true;
        await playMove(new Chess(step.fen).move(wrongSan));
        await page.waitForSelector('.feedback.bad');
        ok((await page.locator('.feedback.bad').textContent()).includes(step.wrong[wrongSan].slice(0, 20)), `step ${i + 1} move: wrong move gets its own explanation`);
        await page.waitForTimeout(1000);
      }
      if (i === lastMoveStep) {
        await page.getByRole('button', { name: 'Hint' }).click();
        await page.getByRole('button', { name: 'Show answer' }).click();
        await page.waitForSelector('.feedback.good .verdict', { timeout: 20000 });
        ok((await page.locator('.verdict').textContent()) === 'Here is the answer.', `step ${i + 1} move: "Show answer" plays the line and says so`);
        ok((await page.locator('.answer-line').textContent()).includes(Array.isArray(step.line[0]) ? step.line[0][0] : step.line[0]), `step ${i + 1} move: the answer is written out`);
      } else {
        await solveLine(step.fen, step.line);
        await page.waitForSelector('.feedback.good .verdict');
        ok(!(await next.isDisabled()), `step ${i + 1} move: solved`);
      }
    } else if (step.type === 'choice') {
      const wrongIdx = step.options.findIndex((o) => !o.correct), rightIdx = step.options.findIndex((o) => o.correct);
      if (!triedWrongChoice) { triedWrongChoice = true; await page.locator('.option').nth(wrongIdx).click(); ok(await page.locator('.option.wrong').count() === 1, `step ${i + 1} choice: wrong answer marked`); }
      await page.locator('.option').nth(rightIdx).click();
      ok(await page.locator('.option.right').count() === 1, `step ${i + 1} choice: right answer accepted`);
    } else if (step.type === 'squares') {
      if (!triedWrongSquare) {
        triedWrongSquare = true;
        const miss = ['h1', 'a8', 'h8', 'a1'].find((s) => !step.targets.includes(s));
        await tap(miss);
        await page.waitForSelector('.feedback.bad');
        ok(true, `step ${i + 1} squares: wrong square rejected`);
      }
      for (const t of step.targets) await tap(t);
      await page.waitForSelector('.feedback.good');
      ok(!(await next.isDisabled()), `step ${i + 1} squares: all targets found`);
    }
    await next.click();
  }
  await page.waitForSelector('.finish-card');
  const afterLesson = await store();
  ok(afterLesson.lessons[lessonId]?.done === true, 'lesson saved as done');
  ok(afterLesson.lessons[lessonId].best < 100 && afterLesson.lessons[lessonId].best > 0, `score reflects the deliberate mistakes (${afterLesson.lessons[lessonId].best}%)`);

  // ---------------------------------------------------------------- practice puzzles
  console.log('Practice');
  const bank = json('data/puzzles/fork.json');
  const toSpec = (p) => { const c = new Chess(p[1]); const sans = p[2].split(' ').map((u) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); const s = new Chess(p[1]); s.move(sans[0]); return { fen: s.fen(), line: sans.slice(1) }; };
  await page.goto(`${BASE}#practice-fork`);
  await page.waitForSelector(`${BOARD}[data-puzzle]`);
  await page.waitForFunction(() => document.querySelector('.task')?.textContent.includes('to move'));
  let id = await page.locator(BOARD).getAttribute('data-puzzle');
  let spec = toSpec(bank.find((p) => p[0] === id));
  await solveLine(spec.fen, spec.line);
  await page.waitForSelector('.rating-change');
  let st = await store();
  ok(st.rating > 1000, `solving a puzzle raises the rating (${st.rating})`);
  ok(st.themes.fork.solved === 1, 'solved puzzle counted for its theme');

  await page.locator('.panel-actions .btn.primary').click();
  await page.waitForFunction((old) => document.querySelector('.play-board .board').dataset.puzzle !== old, id);
  await page.waitForFunction(() => document.querySelector('.task')?.textContent.includes('to move'));
  id = await page.locator(BOARD).getAttribute('data-puzzle');
  const second = bank.find((p) => p[0] === id);
  spec = toSpec(second);
  const c = new Chess(spec.fen);
  const best = c.move(spec.line[0]); c.undo();
  const bad = c.moves({ verbose: true }).find((m) => m.san !== best.san && !m.san.includes('#') && !m.promotion);
  await playMove(bad);
  await page.waitForSelector('.feedback.bad');
  const before = st.rating;
  st = await store();
  ok(st.rating < before, `a wrong move lowers the rating (${before} → ${st.rating})`);
  ok(st.review.length === 1 && st.review[0].id === id, 'missed puzzle goes on the review pile');
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: 'Show answer' }).click();
  await page.waitForSelector('.result:not([hidden])');
  ok(true, 'show answer plays out the solution');

  // ---------------------------------------------------------------- review, including a promotion
  console.log('Review');
  await page.goto(`${BASE}#review`);
  await page.waitForSelector('.finish-card');
  ok((await page.locator('.finish-card h1').textContent()).includes('Nothing to review'), 'nothing due on the same day');
  const promo = json('data/puzzles/promotion.json').find((p) => { const s = toSpec(p); return /=/.test(s.line[0]) && s.line.length <= 3; });
  await page.evaluate(({ id, promo }) => {
    const s = JSON.parse(localStorage.getItem('knight-school.v1'));
    s.review = [{ ...s.review.find((r) => r.id === id), due: '2000-01-01' }, { id: promo[0], fen: promo[1], moves: promo[2], rating: promo[3], theme: 'promotion', box: 0, due: '2000-01-02' }];
    localStorage.setItem('knight-school.v1', JSON.stringify(s));
  }, { id, promo });
  await page.reload();
  await page.waitForSelector(`${BOARD}[data-puzzle]`);
  await page.waitForFunction(() => document.querySelector('.task')?.textContent.includes('to move'));
  await solveLine(spec.fen, spec.line);
  await page.waitForSelector('.result:not([hidden])');
  await page.locator('.panel-actions .btn.primary').click();
  await page.waitForFunction((pid) => document.querySelector('.play-board .board').dataset.puzzle === pid, promo[0]);
  await page.waitForFunction(() => document.querySelector('.task')?.textContent.includes('to move'));
  const pspec = toSpec(promo);
  await solveLine(pspec.fen, pspec.line);
  await page.waitForSelector('.result:not([hidden])');
  ok(true, 'promotion chooser works');
  await page.locator('.panel-actions .btn.primary').click();
  await page.waitForSelector('.finish-card');
  ok((await page.locator('.finish-card .score').textContent()).includes('2 of 2'), 'review session reports both solved');
  st = await store();
  ok(st.review.length === 2 && st.review.every((r) => r.box === 1), 'solved review puzzles move to a longer gap');

  // ---------------------------------------------------------------- a game against the coach
  console.log('Play the coach');
  const PB = '.coach-game .board';
  const coachText = () => page.locator('.coach-text').innerText();
  const moveCount = () => page.locator('.game-moves li').count();
  const putGame = async (game) => {
    await page.evaluate((g) => {
      const s = JSON.parse(localStorage.getItem('knight-school.v1') || '{"v":1}');
      s.game = g;
      localStorage.setItem('knight-school.v1', JSON.stringify(s));
    }, game);
    await page.goto(`${BASE}#play`);
    await page.reload();   // progress is read once, when the page loads
    await page.waitForSelector(`${PB}.interactive`, { timeout: 30000 });
  };
  const counts = { warned: 0, takenBack: 0, playedOn: 0, chances: 0, chancesTaken: 0, hints: 0 };
  const italian = { v: 1, colour: 'w', level: 'steady', seed: 7, sans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'], flags: {}, tags: [], sinceSlip: 99, slips: 0, counts };

  await page.goto(`${BASE}#home`);
  await page.waitForSelector('.hero');
  ok(await page.locator('.masthead nav a[href="#play"]').count() === 1 && await page.locator('.extras a[href="#play"]').count() === 1, 'the coach is in the menu and under Extra practice');
  await page.goto(`${BASE}#play`);
  await page.waitForSelector('.setup');
  ok(await page.locator('.setup input[name="colour"]').count() === 3 && await page.locator('.setup input[name="level"]').count() === 3, 'set-up offers a colour and three strengths');
  await page.locator('.choice', { hasText: 'Black' }).click();
  await page.getByRole('button', { name: 'Start game' }).click();
  await page.waitForSelector(`${PB}.interactive`, { timeout: 40000 });
  ok(await page.locator(PB).getAttribute('data-orientation') === 'b' && await moveCount() === 1, 'playing Black: the board is turned round and the coach moves first');
  ok(await page.locator('.evalbar-fill').count() === 1 && /level|better|winning/i.test(await page.locator('.advantage').innerText()), 'the advantage bar and its words are showing');
  st = await store();
  ok(st.game?.sans.length === 1 && st.coach.colour === 'b', 'the game is saved as it goes');

  await putGame(italian);
  ok(await moveCount() === 6, 'a saved game comes back where it stopped');
  await page.waitForFunction(() => document.querySelector('.opening')?.textContent.includes('Italian Game'), null, { timeout: 15000 });
  ok((await page.locator('.opening').innerText()).startsWith('Opening: Italian Game'), 'the opening is named');
  ok(await page.locator('.material').getAttribute('aria-label') === 'Material is level' && (await page.locator('.material').innerText()).toLowerCase().includes('level'), 'the material count starts level');
  await playMove({ from: 'c4', to: 'a6' }, PB);
  await page.waitForSelector('.coach-say.warn', { timeout: 40000 });
  ok((await coachText()).includes('That move loses your bishop. I can take it on a6.'), 'a blunder is caught before the coach replies, and explained');
  ok((await page.locator('.game-moves li').last().innerText()).includes('Ba6??') && await moveCount() === 7, 'the coach waits instead of taking the piece');
  ok((await page.locator('.advantage').innerText()).toLowerCase().includes('i am'), 'the bar swings to the coach');
  await page.getByRole('button', { name: 'Show me why' }).click();
  await page.waitForFunction(() => document.querySelector('.coach-text')?.textContent.includes('take your move back'), null, { timeout: 30000 });
  ok(/I take your bishop on a6 with my (pawn|knight)\./.test(await coachText()) && (await coachText()).includes('So I win a bishop.'), 'Show me why plays the punishing line and says in words what happens');
  await page.getByRole('button', { name: 'Show a better move' }).click();
  await page.waitForFunction(() => document.querySelector('.coach-text')?.textContent.includes('A better move was'), null, { timeout: 30000 });
  ok(/A better move was 4\.[A-Za-z0-9+-]+\./.test(await coachText()) && await moveCount() === 7, 'Show a better move plays a stronger move and names it, without changing the game');
  ok(await page.getByRole('button', { name: 'Show a better move' }).count() === 0 && await page.getByRole('button', { name: 'Take it back' }).count() === 1, 'after watching, the choice is still to take back or play on');
  await page.getByRole('button', { name: 'Take it back' }).click();
  await page.waitForSelector(`${PB}.interactive`);
  st = await store();
  ok(await moveCount() === 6 && st.game.sans.length === 6 && st.game.counts.takenBack === 1, 'Take it back puts the move back');
  ok((await coachText()).includes('ask what I could take'), 'the coach gives a nudge for the second try');
  await page.getByRole('button', { name: 'Hint' }).click();
  await page.waitForSelector(`${PB} .ov.mark`);
  ok(true, 'Hint marks the piece to move');
  await playMove({ from: 'e1', to: 'g1' }, PB);
  await page.waitForFunction(() => document.querySelectorAll('.game-moves li').length === 8, null, { timeout: 40000 });
  await page.waitForSelector(`${PB}.interactive`);
  ok(!(await page.locator('.coach-say').getAttribute('class')).includes('warn'), 'a sound move is answered without a warning');
  await page.getByRole('button', { name: 'Take back' }).click();
  ok(await moveCount() === 6, 'Take back undoes your move and the reply');

  // a move that is only a little worse: the coach says why and the game goes on, with the better move on offer
  await playMove({ from: 'b1', to: 'a3' }, PB);
  await page.waitForFunction(() => document.querySelectorAll('.game-moves li').length === 8, null, { timeout: 40000 });
  await page.waitForSelector(`${PB}.interactive`);
  ok(/edge of the board/.test(await coachText()) && / was (much stronger|better)\./.test(await coachText()) && !(await page.locator('.coach-say').getAttribute('class')).includes('warn'), 'a slightly weaker move gets a reason and a better move, not a stop');
  ok((await page.locator('.game-moves').innerText()).includes('Na3?!'), 'and is marked in the move list');
  await page.getByRole('button', { name: 'Show a better move' }).click();
  await page.waitForFunction(() => document.querySelector('.coach-text')?.textContent.includes('A better move was'), null, { timeout: 60000 });
  await page.waitForSelector(`${PB}.interactive`);
  ok(await moveCount() === 8 && await page.getByRole('button', { name: 'Show a better move' }).count() === 0, 'the better move can be watched afterwards, and the game carries on');
  await page.getByRole('button', { name: 'Take back' }).click();
  ok(await moveCount() === 6, 'and Take back lets you try it');

  // a quiet mistake: nothing is lost, but the coach stops and gives the reason
  await playMove({ from: 'e1', to: 'e2' }, PB);
  await page.waitForSelector('.coach-say.warn', { timeout: 40000 });
  ok(/can never castle/.test(await coachText()) && await moveCount() === 7, 'a move that loses nothing but spoils the position is stopped and explained');
  ok(await page.locator('.coach-say a[href="#lesson-king-safety"]').count() === 1, 'with a pointer to the lesson on it');
  st = await store();
  ok(st.game.tags.some((t) => t.kind === 'weaker' && t.fault === 'king-walk') && st.game.tags.some((t) => t.fault === 'rim'), 'the kind of each slip is kept for the rundown at the end');
  await page.getByRole('button', { name: 'Show a better move' }).click();
  await page.waitForFunction(() => document.querySelector('.coach-text')?.textContent.includes('A better move was'), null, { timeout: 60000 });
  ok(/A better move was 4\.\S+\. \S/.test((await coachText()).replace(/\n+/g, ' ')), 'the better move comes with what it does');
  await page.getByRole('button', { name: 'Take it back' }).click();
  await page.waitForSelector(`${PB}.interactive`);

  await playMove({ from: 'c4', to: 'a6' }, PB);
  await page.waitForSelector('.coach-say.warn', { timeout: 40000 });
  await page.getByRole('button', { name: 'Play on' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.game-moves li').length === 8, null, { timeout: 40000 });
  ok(/[bN]xa6/.test(await page.locator('.game-moves li').last().innerText()), 'Play on lets the mistake stand, and the coach punishes it');
  ok(await page.locator('.material').getAttribute('aria-label') === 'I am 3 points ahead in material' && await page.locator('.material .mat-piece').count() === 1, 'the material count shows the piece the coach has won');

  await putGame({ ...italian, debug: { slip: true } });
  await playMove({ from: 'e1', to: 'g1' }, PB);
  await page.waitForSelector('.coach-say.chance', { timeout: 60000 });
  st = await store();
  ok(st.game.counts.chances === 1 && st.game.slips === 1, 'the coach says so when it has made a mistake');
  await page.getByRole('button', { name: 'Hint' }).click();
  await page.waitForFunction(() => /You can win|There is a/.test(document.querySelector('.coach-text')?.textContent || ''));
  ok(true, 'the first hint says what there is to win, without giving the move');
  await page.getByRole('button', { name: 'Hint' }).click();
  await page.getByRole('button', { name: 'Hint' }).click();
  await page.waitForSelector(`${PB} ~ * , ${PB} .board-arrows line`);
  const arrow = await page.locator(`${PB} .board-arrows line`).count();
  ok(arrow === 1, 'further hints lead to an arrow');
  const scrollPlay = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  ok(!scrollPlay, 'no sideways scrolling on the game screen');
  await page.getByRole('button', { name: 'New game' }).click();
  await page.getByRole('button', { name: 'Yes, new game' }).click();
  await page.waitForSelector('.setup');
  st = await store();
  ok(st.game === null, 'New game clears the saved game');

  await putGame({ ...italian, colour: 'b', level: 'gentle', sans: ['f3', 'e5', 'g4'], notes: [{ move: '1...e5', text: 'An example note.', back: true }] });
  await playMove({ from: 'd8', to: 'h4' }, PB);
  await page.waitForSelector('.game-summary', { timeout: 30000 });
  st = await store();
  ok((await coachText()).includes('Checkmate. You beat me!') && st.coach.played === 1 && st.coach.won === 1 && st.game === null, 'checkmate ends the game and the win is counted');
  ok(await page.locator('.game-recap li').count() === 1 && await page.locator('.game-recap a[href="#lesson-checks-captures-threats"]').count() === 1, 'the end of the game recaps the warned moves and points to a lesson');
  await page.getByRole('button', { name: 'Play again' }).click();
  await page.waitForSelector('.setup');

  // a protected pawn that is lost all the same: the coach counts the attackers and the defenders
  await putGame({ ...italian, colour: 'w', level: 'steady', sans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Bc5', 'Nc3', 'd6'], notes: [] });
  await playMove({ from: 'd3', to: 'd4' }, PB);
  await page.waitForSelector('.coach-say.warn', { timeout: 40000 });
  ok(/three pieces attacking d4: my pawn, knight and bishop\. You have only two protecting it: your knight and queen\./.test(await coachText()), 'a piece with more attackers than defenders is explained by counting them');
  await page.getByRole('button', { name: 'Show me why' }).click();
  await page.waitForFunction(() => document.querySelector('.coach-text')?.textContent.includes('take your move back'), null, { timeout: 60000 });
  ok(/Say you take back with your knight\..*Then I take again with my knight\..*you run out of pieces first/.test((await coachText()).replace(/\n+/g, ' ')), 'and Show me why plays the taking back out to the end');
  await page.getByRole('button', { name: 'Take it back' }).click();
  await page.waitForSelector(`${PB}.interactive`);

  // the rundown after a game: what went well and what to work on, counted from the moves
  const legal = ['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'h6', 'Nc3', 'a6', 'd3', 'b5', 'Bb3', 'Bg4', 'O-O', 'a5', 'a3', 'a4', 'Ba2', 'Nc6', 'Nxe5', 'Bxd1', 'Bxf7+', 'Ke7'];
  await putGame({ ...italian, colour: 'w', level: 'gentle', sans: legal, notes: [], tags: [{ ply: 8, kind: 'weaker', fault: 'flank-pawn' }] });
  await playMove({ from: 'c3', to: 'd5' }, PB);
  await page.waitForSelector('.game-summary', { timeout: 30000 });
  const rundown = (await page.locator('.game-rundown').innerText()).replace(/\n+/g, ' ');
  ok(/What you did well/.test(rundown) && /You castled on move 7/.test(rundown) && /pawn in the centre/.test(rundown), 'after the game the coach says what went well');
  ok(!/What to work on/.test(rundown) || await page.locator('.game-rundown a[href^="#lesson-"]').count() >= 1, 'and anything to work on points to a lesson');
  await page.getByRole('button', { name: 'Play again' }).click();
  await page.waitForSelector('.setup');
  // giving a game up half way still gets the rundown
  await putGame({ ...italian, colour: 'w', level: 'gentle', sans: legal.slice(0, 18), notes: [], tags: [{ ply: 14, kind: 'hangs', fault: null }, { ply: 16, kind: 'hangs', fault: null }] });
  await page.getByRole('button', { name: 'New game' }).click();
  await page.getByRole('button', { name: 'Yes, new game' }).click();
  await page.waitForSelector('.game-rundown');
  st = await store();
  ok(/left a piece where I could take it twice \(moves 8 and 9\)/.test(await coachText()) && st.game === null, 'a game given up half way gets a rundown too');
  ok(await page.locator('.game-rundown a[href="#lesson-checks-captures-threats"]').count() === 1, 'with a link to the lesson');
  await page.getByRole('button', { name: 'New game' }).click();
  await page.waitForSelector('.setup');
  ok((await page.locator('.setup').innerText()).includes('2 played, 2 won'), 'the set-up screen shows the games so far');

    // ---------------------------------------------------------------- menus
  console.log('Menus');
  await page.goto(`${BASE}#practice`);
  await page.waitForSelector('.theme-tile');
  ok(await page.locator('.theme-tile').count() > 40, 'practice menu lists the themes');
  await page.goto(`${BASE}#track-${lesson.track}`);
  await page.waitForSelector('.lesson-row');
  ok(await page.locator('.lesson-state.done').count() >= 1, 'finished lesson shows as done in its track');
  await page.goto(`${BASE}#progress`);
  await page.waitForSelector('.stats');
  await page.getByRole('button', { name: 'Reset all progress' }).click();
  await page.getByRole('button', { name: 'Yes, start again' }).click();
  st = await store();
  ok(st.rating === 1000 && Object.keys(st.lessons).length === 0, 'reset clears everything');
  await page.goto(`${BASE}#nonsense`);
  await page.waitForSelector('.hero');
  ok(page.url().endsWith('#home'), 'unknown address goes home');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  ok(!wide, 'no sideways scrolling');
} catch (e) {
  problems.push(`test crashed: ${e.message.split('\n')[0]}`);
  await page.screenshot({ path: join(ROOT, '.cache', 'e2e-failure.png') }).catch(() => {});
}

await browser.close();
server.kill();
console.log(problems.length ? `\n${problems.length} problem(s):\n${problems.join('\n')}` : `\nAll ${checks} checks passed (${desktop ? 'desktop, dragging' : 'phone, tapping'}).`);
process.exit(problems.length ? 1 : 0);
