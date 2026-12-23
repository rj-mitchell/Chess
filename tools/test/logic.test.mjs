import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { expectedScore, newRating, streakLength, nextReview, REVIEW_GAPS } from '../../js/store.js';
import { pickPuzzle, warmupPuzzle } from '../../js/puzzle.js';
import { puzzleToExercise } from '../../js/exercise.js';
import { rich, addDays, daysBetween } from '../../js/util.js';
import { THEMES } from '../themes.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const json = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

test('rating: equal opponents score half, and results move the rating the right way', () => {
  assert.equal(expectedScore(1200, 1200), 0.5);
  assert.ok(expectedScore(1400, 1000) > 0.9);
  assert.ok(newRating(1000, 1000, true) > 1000);
  assert.ok(newRating(1000, 1000, false) < 1000);
  assert.ok(newRating(1000, 1600, true) - 1000 > 1000 - newRating(1000, 1600, false), 'beating a hard puzzle gains more than failing it loses');
  assert.ok(newRating(1000, 1000, true, 0) - 1000 > newRating(1000, 1000, true, 100) - 1000, 'early puzzles move the rating faster');
  assert.equal(newRating(400, 2000, false), 400);
});

test('streak counts back from today, or from yesterday if today is empty', () => {
  const days = { '2026-03-01': 1, '2026-03-02': 2, '2026-03-03': 1 };
  assert.equal(streakLength(days, '2026-03-03'), 3);
  assert.equal(streakLength(days, '2026-03-04'), 3);
  assert.equal(streakLength(days, '2026-03-05'), 0);
  assert.equal(streakLength({}, '2026-03-05'), 0);
});

test('dates cross month ends correctly', () => {
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(daysBetween('2026-02-27', '2026-03-02'), 3);
});

test('review: a solved card waits longer each time, a missed one starts again', () => {
  let card = { id: 'x', box: 0, due: '2026-03-01' };
  card = nextReview(card, true, '2026-03-01');
  assert.deepEqual([card.box, card.due], [1, addDays('2026-03-01', REVIEW_GAPS[1])]);
  const missed = nextReview(card, false, '2026-03-10');
  assert.deepEqual([missed.box, missed.due], [0, '2026-03-11']);
  let c = { id: 'y', box: 0 };
  for (let i = 0; i < REVIEW_GAPS.length - 1; i++) c = nextReview(c, true, '2026-03-01');
  assert.equal(nextReview(c, true, '2026-03-01'), null, 'learned after the last gap');
});

test('puzzle picker prefers unsolved puzzles near the rating', () => {
  const list = Array.from({ length: 60 }, (_, i) => [`p${i}`, 'fen', 'moves', 600 + i * 20]);
  for (let n = 0; n < 50; n++) {
    const p = pickPuzzle(list, 1200, new Set(), new Set());
    assert.ok(Math.abs(p[3] - 1160) <= 110, `rating ${p[3]} is near the target`);
  }
  const solved = new Set(list.filter((p) => p[0] !== 'p3').map((p) => p[0]));
  assert.equal(pickPuzzle(list, 1200, solved, new Set())[0], 'p3', 'falls back to the only unsolved puzzle');
  assert.ok(pickPuzzle(list, 1200, new Set(list.map((p) => p[0])), new Set()), 'repeats when everything is solved');
  assert.equal(pickPuzzle([], 1200), null);
});

test('warm-up puzzle is the same all day and easy', () => {
  const mixed = json('data/puzzles/mixed.json');
  const a = warmupPuzzle(mixed, '2026-05-05');
  assert.deepEqual(a, warmupPuzzle(mixed, '2026-05-05'));
  assert.ok(a[3] >= 700 && a[3] <= 1100);
  const week = new Set(['01', '02', '03', '04', '05', '06', '07'].map((d) => warmupPuzzle(mixed, `2026-06-${d}`)[0]));
  assert.ok(week.size >= 5, 'different days give different puzzles');
});

test('lesson text is escaped before formatting', () => {
  assert.equal(rich('A **fork** <b>'), '<p>A <strong>fork</strong> &lt;b&gt;</p>');
  assert.equal(rich('one\n\ntwo'), '<p>one</p><p>two</p>');
});

test('puzzle bank: every puzzle is playable and the index matches the files', () => {
  const index = json('data/puzzles/index.json');
  assert.equal(index.themes.length, THEMES.length);
  for (const t of [...index.themes, index.mixed]) {
    const list = json(`data/puzzles/${t.key}.json`);
    assert.equal(list.length, t.count, `${t.key} count`);
    assert.ok(list.length >= 150, `${t.key} has enough puzzles`);
    for (const p of list.filter((_, i) => i % 6 === 0)) {
      assert.equal(p.length, 4);
      const ex = puzzleToExercise(p);
      assert.ok(ex.line.length % 2 === 1, `${p[0]} ends on the solver's move`);
      const c = new Chess(p[1]);
      c.move(ex.setup);
      for (const san of ex.line) c.move(san);
    }
  }
});

test('lessons: curriculum, index and files agree, and every lesson passes the structure check', () => {
  const curriculum = json('data/curriculum.json');
  const index = json('data/lessons/index.json');
  const files = readdirSync(join(ROOT, 'data/lessons')).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => f.replace('.json', '')).sort();
  const listed = curriculum.tracks.flatMap((t) => t.lessons).sort();
  assert.deepEqual(files, listed, 'every lesson file is in the curriculum and every listed lesson exists');
  assert.deepEqual(index.tracks.map((t) => t.lessons.map((l) => l.id)), curriculum.tracks.map((t) => t.lessons), 'index.json is up to date (run npm run index)');
  const r = spawnSync(process.execPath, [join(ROOT, 'tools/validate.mjs'), '--no-engine'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout.split('\n').filter((l) => l.startsWith('ERROR')).slice(0, 20).join('\n'));
});
