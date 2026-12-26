// Builds data/openings.json: the name of the opening for each known opening position.
//
// Source: the Lichess openings list (CC0), https://github.com/lichess-org/chess-openings
// Download a.tsv, b.tsv, c.tsv, d.tsv and e.tsv from it into one folder, then run
//   node tools/build-openings.mjs path/to/folder
//
// The file maps a position (the board and whose turn it is) to a name, so an opening is recognised
// whatever order the moves were played in. Names use British spelling, like the rest of the app.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Chess } from 'chess.js';

const dir = process.argv[2];
if (!dir) { console.error('usage: node tools/build-openings.mjs <folder with a.tsv ... e.tsv>'); process.exit(1); }

export const british = (name) => name.replace(/\bDefense(s?)\b/g, 'Defence$1').replace(/\bCenter\b/g, 'Centre');
const key = (chess) => chess.fen().split(' ').slice(0, 2).join(' ');

const book = {};
let rows = 0, bad = 0;
for (const f of ['a', 'b', 'c', 'd', 'e']) {
  const lines = readFileSync(join(dir, `${f}.tsv`), 'utf8').split('\n').slice(1);
  for (const line of lines) {
    const [, name, pgn] = line.split('\t');
    if (!name || !pgn) continue;
    rows++;
    const chess = new Chess();
    try {
      for (const san of pgn.replace(/\d+\.+/g, ' ').split(/\s+/).filter(Boolean)) chess.move(san);
    } catch { bad++; continue; }
    const k = key(chess);
    if (!book[k]) book[k] = british(name.trim());
  }
}
const sorted = Object.fromEntries(Object.entries(book).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(new URL('../data/openings.json', import.meta.url), JSON.stringify(sorted));
console.log(`${rows} openings read, ${bad} skipped, ${Object.keys(sorted).length} positions written`);
