#!/usr/bin/env node
// Write data/lessons/index.json: the lesson list the app shows, in curriculum order.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(ROOT, 'data', 'lessons');
const curriculum = JSON.parse(readFileSync(join(ROOT, 'data', 'curriculum.json'), 'utf8'));
const listed = new Set();
let missing = 0;

const tracks = curriculum.tracks.map((t) => ({
  key: t.key, name: t.name, blurb: t.blurb,
  lessons: t.lessons.flatMap((id) => {
    listed.add(id);
    const file = join(dir, `${id}.json`);
    if (!existsSync(file)) { console.warn(`missing lesson file: ${id}`); missing++; return []; }
    const l = JSON.parse(readFileSync(file, 'utf8'));
    if (l.track !== t.key) console.warn(`${id}: track is "${l.track}" but the curriculum lists it under "${t.key}"`);
    return [{ id, title: l.title, blurb: l.blurb, steps: l.steps.length, minutes: Math.max(4, Math.round(l.steps.length * 0.8)) }];
  }),
}));
for (const f of readdirSync(dir)) {
  if (f.endsWith('.json') && f !== 'index.json' && !listed.has(f.replace('.json', ''))) console.warn(`not in curriculum: ${f}`);
}
writeFileSync(join(dir, 'index.json'), JSON.stringify({ tracks }, null, 1) + '\n');
console.log(`index.json: ${tracks.map((t) => `${t.key} ${t.lessons.length}`).join(', ')}${missing ? ` (${missing} missing)` : ''}`);
