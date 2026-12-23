#!/usr/bin/env node
// Build the practice puzzle bank from the Lichess puzzle database (CC0).
//
//   1. Download https://database.lichess.org/lichess_db_puzzle.csv.zst
//   2. Decompress it (zstd -d, or Python's zstandard with read_across_frames=True)
//   3. node tools/build-puzzles.mjs path/to/lichess_db_puzzle.csv
//
// Step 3 writes a filtered copy to .cache/puzzles.csv (used by tools/find-puzzles.mjs)
// and the per-theme files in data/puzzles/ that the app loads.
import { createReadStream, createWriteStream, existsSync, mkdirSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { THEMES, GROUPS } from './themes.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILTERED = join(ROOT, '.cache', 'puzzles.csv');
const OUT = join(ROOT, 'data', 'puzzles');

const MIN_RATING = 600;
const MAX_RATING = 1800;
const BUCKET = 100;
const PER_BUCKET = 20;           // puzzles per 100 rating points, per theme
const MIX_PER_BUCKET = 30;

const src = process.argv[2];

async function filter() {
  mkdirSync(dirname(FILTERED), { recursive: true });
  const rl = createInterface({ input: createReadStream(src), crlfDelay: Infinity });
  const outStream = createWriteStream(FILTERED);
  let total = 0, kept = 0;
  for await (const line of rl) {
    total++;
    if (total === 1) continue; // header
    const f = line.split(',');
    const rating = +f[3], dev = +f[4], pop = +f[5], plays = +f[6];
    if (rating < MIN_RATING || rating > MAX_RATING + 150) continue;
    if (dev > 90 || pop < 85 || plays < 800) continue;
    const plies = f[2].split(' ').length;
    if (plies > 8 || plies % 2) continue;
    kept++;
    // id,fen,moves,rating,popularity,plays,themes,openingTags
    if (!outStream.write(`${f[0]},${f[1]},${f[2]},${rating},${pop},${plays},${f[7]},${f[9] || ''}\n`)) await once(outStream, 'drain');
  }
  outStream.end();
  await once(outStream, 'finish');
  console.log(`read ${total - 1} puzzles, kept ${kept} -> ${FILTERED}`);
}

function sane(fen, moves) {
  // every move must be legal, and the player's last move must not leave the puzzle hanging mid-line
  try {
    const c = new Chess(fen);
    for (const u of moves.split(' ')) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    return true;
  } catch { return false; }
}

async function select() {
  const rl = createInterface({ input: createReadStream(FILTERED), crlfDelay: Infinity });
  const byTheme = new Map(THEMES.map((t) => [t.key, []]));
  const lichessKey = new Map(THEMES.filter((t) => t.lichess).map((t) => [t.lichess, t.key]));
  const openingKeys = THEMES.filter((t) => t.opening).map((t) => ({ key: t.key, tags: [].concat(t.opening) }));
  for await (const line of rl) {
    const [id, fen, moves, rating, pop, plays, themes, openings] = line.split(',');
    if (+rating > MAX_RATING) continue;
    const rec = { id, fen, moves, rating: +rating, pop: +pop, plays: +plays, themes: themes.split(' ') };
    for (const th of rec.themes) { const k = lichessKey.get(th); if (k) byTheme.get(k).push(rec); }
    if (openings) {
      const fullmove = +fen.split(' ')[5];
      if (fullmove <= 16) {
        const family = openings.split(' ')[0];
        for (const o of openingKeys) if (o.tags.includes(family)) byTheme.get(o.key).push(rec);
      }
    }
  }

  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (f.endsWith('.json')) unlinkSync(join(OUT, f));

  const pick = (list, perBucket) => {
    const chosen = [];
    for (let lo = MIN_RATING; lo < MAX_RATING; lo += BUCKET) {
      const inBucket = list.filter((p) => p.rating >= lo && p.rating < lo + BUCKET)
        .sort((a, b) => b.pop - a.pop || b.plays - a.plays || (a.id < b.id ? -1 : 1));
      let n = 0;
      for (const p of inBucket) {
        if (n >= perBucket) break;
        if (!sane(p.fen, p.moves)) continue;
        chosen.push(p); n++;
      }
    }
    return chosen.sort((a, b) => a.rating - b.rating || (a.id < b.id ? -1 : 1));
  };
  const write = (key, list) => {
    const body = list.map((p) => JSON.stringify([p.id, p.fen, p.moves, p.rating])).join(',\n');
    writeFileSync(join(OUT, `${key}.json`), `[\n${body}\n]\n`);
  };

  const index = { source: 'Lichess puzzle database (CC0), https://database.lichess.org/#puzzles', groups: GROUPS, themes: [] };
  for (const t of THEMES) {
    const chosen = pick(byTheme.get(t.key), PER_BUCKET);
    write(t.key, chosen);
    index.themes.push({ key: t.key, group: t.group, name: t.name, blurb: t.blurb, count: chosen.length, min: chosen[0]?.rating ?? 0, max: chosen.at(-1)?.rating ?? 0 });
    console.log(`${t.key.padEnd(24)} ${String(chosen.length).padStart(4)}  (from ${byTheme.get(t.key).length})`);
  }

  // A mixed set: an even spread across the tactic, mate and endgame themes.
  const seen = new Set();
  const pool = [];
  const sources = THEMES.filter((t) => t.group !== 'openings').map((t) => byTheme.get(t.key)
    .slice().sort((a, b) => b.pop - a.pop || b.plays - a.plays || (a.id < b.id ? -1 : 1)));
  for (let i = 0; pool.length < 6000 && i < 400; i++) {
    for (const s of sources) { const p = s[i]; if (p && !seen.has(p.id)) { seen.add(p.id); pool.push(p); } }
  }
  const mix = pick(pool, MIX_PER_BUCKET);
  write('mixed', mix);
  index.mixed = { key: 'mixed', name: 'Mixed puzzles', blurb: 'Anything can happen. Just like a real game.', count: mix.length, min: mix[0].rating, max: mix.at(-1).rating };
  console.log(`${'mixed'.padEnd(24)} ${String(mix.length).padStart(4)}`);
  writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 1) + '\n');
}

if (src) await filter();
if (!existsSync(FILTERED)) { console.error('No filtered puzzle file. Run with the path to lichess_db_puzzle.csv first.'); process.exit(1); }
await select();
