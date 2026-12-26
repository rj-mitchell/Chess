// Progress kept on this device: finished lessons, puzzle rating, review pile, streak.
import { today, addDays, daysBetween } from './util.js';

const KEY = 'knight-school.v1';
export const START_RATING = 1000;
export const REVIEW_GAPS = [1, 3, 7, 14]; // days until a missed puzzle comes back; after the last gap it is learned

// ------------------------------------------------------------ pure logic (unit tested)
export function expectedScore(player, puzzle) {
  return 1 / (1 + 10 ** ((puzzle - player) / 400));
}

/** New rating after one puzzle. Moves faster for the first 30 puzzles while it finds your level. */
export function newRating(player, puzzle, solved, played = 100) {
  const k = played < 30 ? 40 : 20;
  const next = player + k * ((solved ? 1 : 0) - expectedScore(player, puzzle));
  return Math.round(Math.max(400, Math.min(2400, next)));
}

/** Days in a row with some training, counting back from today (or yesterday if today is still empty). */
export function streakLength(days, now = today()) {
  let d = days[now] ? now : addDays(now, -1);
  let n = 0;
  while (days[d]) { n++; d = addDays(d, -1); }
  return n;
}

/** Where a review card goes after an attempt. Returns null when the puzzle is learned. */
export function nextReview(card, solved, now = today()) {
  if (!solved) return { ...card, box: 0, due: addDays(now, REVIEW_GAPS[0]) };
  const box = card.box + 1;
  if (box >= REVIEW_GAPS.length) return null;
  return { ...card, box, due: addDays(now, REVIEW_GAPS[box]) };
}

export function blank() {
  return { v: 1, lessons: {}, rating: START_RATING, played: 0, themes: {}, review: [], days: {}, warmup: null,
    game: null, coach: { played: 0, won: 0, drawn: 0, lost: 0, colour: 'w', level: 'steady' } };
}

// ------------------------------------------------------------ storage
function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return blank();
    const data = JSON.parse(raw);
    return data && data.v === 1 ? { ...blank(), ...data } : blank();
  } catch { return blank(); }
}

let state = read();
const listeners = new Set();

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode or full: carry on in memory */ }
  for (const fn of listeners) fn(state);
}

function markDay() {
  const now = today();
  state.days[now] = (state.days[now] || 0) + 1;
  const keys = Object.keys(state.days).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - 120))) delete state.days[k];
}

export const store = {
  get state() { return state; },
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  // lessons
  lesson(id) { return state.lessons[id] || { done: false, best: 0, at: 0 }; },
  saveLessonStep(id, at) {
    const l = { ...this.lesson(id), at };
    state.lessons[id] = l;
    save();
  },
  finishLesson(id, percent) {
    const l = this.lesson(id);
    state.lessons[id] = { done: true, best: Math.max(l.best || 0, percent), at: 0 };
    markDay();
    save();
  },

  // puzzles
  theme(key) { return state.themes[key] || { tried: 0, solved: 0, ids: [] }; },
  /**
   * Record a puzzle attempt.
   * rated: change the rating (false for review and warm-up repeats).
   */
  puzzleResult({ puzzle, theme, solved, rated = true }) {
    const [id, fen, moves, rating] = puzzle;
    const before = state.rating;
    if (rated) {
      state.rating = newRating(state.rating, rating, solved, state.played);
      state.played++;
    }
    const t = { ...this.theme(theme) };
    t.tried++;
    if (solved) { t.solved++; if (!t.ids.includes(id)) t.ids = [...t.ids, id]; }
    state.themes[theme] = t;
    const existing = state.review.find((c) => c.id === id);
    if (!solved) {
      const card = { id, fen, moves, rating, theme, box: 0, due: addDays(today(), REVIEW_GAPS[0]) };
      state.review = [...state.review.filter((c) => c.id !== id), card];
    } else if (existing && existing.due <= today()) {
      const next = nextReview(existing, true);
      state.review = state.review.filter((c) => c.id !== id);
      if (next) state.review.push(next);
    }
    markDay();
    save();
    return { before, after: state.rating };
  },
  reviewResult(id, solved) {
    const card = state.review.find((c) => c.id === id);
    if (!card) return;
    const next = nextReview(card, solved);
    state.review = state.review.filter((c) => c.id !== id);
    if (next) state.review.push(next);
    markDay();
    save();
  },
  dueReviews(now = today()) { return state.review.filter((c) => c.due <= now).sort((a, b) => (a.due < b.due ? -1 : 1)); },
  nextReviewInDays(now = today()) {
    if (!state.review.length) return null;
    const soonest = state.review.map((c) => c.due).sort()[0];
    return Math.max(0, daysBetween(now, soonest));
  },

  warmupDone() { return state.warmup?.date === today() && state.warmup.solved; },
  setWarmup(solved) { state.warmup = { date: today(), solved }; save(); },

  // games against the coach
  get game() { return state.game; },
  saveGame(game) { state.game = game; save(); },
  clearGame() { state.game = null; save(); },
  coachPrefs(colour, level) { state.coach = { ...blank().coach, ...state.coach, colour, level }; save(); },
  /** result: 'won', 'drawn' or 'lost' (from the player's side). */
  finishGame(result) {
    const c = { ...blank().coach, ...state.coach };
    c.played++;
    c[result]++;
    state.coach = c;
    state.game = null;
    markDay();
    save();
  },

  streak() { return streakLength(state.days); },
  trainedToday() { return !!state.days[today()]; },

  reset() { state = blank(); save(); },
};
