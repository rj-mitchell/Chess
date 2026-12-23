#!/usr/bin/env node
// Validate lesson files: structure, move legality, and (with the engine) that every
// exercise has the answer the lesson says it has.
//
//   node tools/validate.mjs                 validate every lesson
//   node tools/validate.mjs forks pins      validate named lessons
//   node tools/validate.mjs --no-engine     structure and legality only (fast)
//   node tools/validate.mjs --dump forks    also print each step with its board, for proof-reading
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { Engine, winPercent, describe, tablebase } from './engine.mjs';
import { loadFen, playSan, uciOf, isSquare, ascii, pvToSan, numbered, wordCount, isPinned, other, pieces } from './lib.mjs';
import { THEME_KEYS } from './themes.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LESSON_DIR = join(ROOT, 'data', 'lessons');
const CACHE_FILE = join(ROOT, '.cache', 'engine.json');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const USE_ENGINE = !flag('--no-engine');
const DUMP = flag('--dump');
const DEPTH = +opt('--depth', 18);
const names = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--depth');

const TRACKS = ['tactics', 'endgames', 'strategy', 'openings'];
const STEP_TYPES = ['show', 'watch', 'move', 'choice', 'squares'];
const US_SPELLING = /\b(center(ed|s)?|defen[sc]eless|defense|color(s|ed)?|favor(ite|s)?|maneuver(s|ed)?|practic(ing|ed)|analyz(e|ed|ing)|realiz(e|ed|ing)|program|traveling|jewelry|gray)\b/i;

// ---------------------------------------------------------------- engine with cache
let cache = {};
let cacheDirty = false;
if (existsSync(CACHE_FILE)) { try { cache = JSON.parse(readFileSync(CACHE_FILE, 'utf8')); } catch { cache = {}; } }
let engine = null;
async function analyse(fen, { depth = DEPTH, multipv = 1, searchmoves = null } = {}) {
  const key = `${fen}|d${depth}|m${multipv}|${searchmoves ? searchmoves.join(',') : ''}`;
  if (cache[key]) return cache[key];
  if (!engine) engine = new Engine();
  const lines = await engine.analyse(fen, { depth, multipv, searchmoves });
  cache[key] = lines.map(({ move, cp, mate, pv }) => ({ move, cp, mate, pv: pv.slice(0, 10) }));
  cacheDirty = true;
  return cache[key];
}
async function tb(fen) {
  const key = `tb|${fen}`;
  if (key in cache) return cache[key];
  const r = await tablebase(fen);
  if (r) { cache[key] = { category: r.category }; cacheDirty = true; }
  return r;
}
function saveCache() {
  if (!cacheDirty) return;
  mkdirSync(dirname(CACHE_FILE), { recursive: true });
  let merged = cache;
  if (existsSync(CACHE_FILE)) { try { merged = { ...JSON.parse(readFileSync(CACHE_FILE, 'utf8')), ...cache }; } catch {} }
  const tmp = `${CACHE_FILE}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(merged));
  renameSync(tmp, CACHE_FILE);
}

// ---------------------------------------------------------------- reporting
const problems = [];
let current = '';
const error = (msg) => problems.push({ level: 'ERROR', where: current, msg });
const warn = (msg) => problems.push({ level: 'warn', where: current, msg });
const out = (s = '') => { if (DUMP) console.log(s); };

// ---------------------------------------------------------------- helpers
/** Resolve a SAN string against a position; it must be legal and spelled exactly as chess.js writes it. */
function resolveSan(fen, san, label) {
  const c = new Chess(fen);
  let mv;
  try { mv = c.move(san, { strict: false }); }
  catch { error(`${label}: "${san}" is not legal here. Legal moves: ${new Chess(fen).moves().join(' ')}`); return null; }
  if (mv.san !== san) error(`${label}: write "${mv.san}" instead of "${san}" (exact notation, including + and #)`);
  return { ...mv, uci: uciOf(mv), fenAfter: c.fen(), mate: c.isCheckmate() };
}

async function scoreOf(fen, uci, lines) {
  const hit = lines.find((l) => l.move === uci);
  if (hit) return hit;
  const [l] = await analyse(fen, { multipv: 1, searchmoves: [uci] });
  return l;
}

function checkText(label, text, { max = 75, required = true } = {}) {
  if (text == null || text === '') { if (required) error(`${label} is missing`); return; }
  if (typeof text !== 'string') { error(`${label} must be a string`); return; }
  const n = wordCount(text);
  if (n > max) error(`${label} is ${n} words; keep it to ${max} or fewer (split the step if needed)`);
  const us = text.match(US_SPELLING);
  if (us) error(`${label}: use British spelling ("${us[0]}")`);
  if (/[“”‘’]/.test(text)) warn(`${label}: use straight quotes`);
  if (/—/.test(text)) error(`${label}: no em-dashes; use a full stop or comma`);
}

function checkAnnotations(step) {
  for (const a of step.arrows || []) {
    if (typeof a !== 'string' || !/^[a-h][1-8][a-h][1-8](:(green|red|blue|yellow))?$/.test(a)) error(`arrow "${a}" must look like "e2e4" or "e2e4:red"`);
  }
  for (const m of step.marks || []) {
    if (typeof m !== 'string' || !/^[a-h][1-8](:(green|red|blue|yellow))?$/.test(m)) error(`mark "${m}" must look like "f7" or "f7:red"`);
  }
  if (step.orientation && !['white', 'black'].includes(step.orientation)) error('orientation must be "white" or "black"');
}

const EVAL_WORDS = ['white-winning', 'black-winning', 'white-better', 'black-better', 'equal', 'draw'];

async function checkFact(fact, baseFen) {
  if (!fact || typeof fact !== 'object') { error('each fact must be an object'); return; }
  let chess;
  try { chess = loadFen(fact.fen || baseFen); } catch (e) { error(`fact: ${e.message}`); return; }
  for (const san of fact.after || []) { try { playSan(chess, san); } catch (e) { error(`fact "after": ${e.message}`); return; } }
  const fen = chess.fen();
  const tag = JSON.stringify(fact);
  if ('eval' in fact) {
    if (!EVAL_WORDS.includes(fact.eval)) { error(`fact eval must be one of ${EVAL_WORDS.join(', ')}`); return; }
    if (!USE_ENGINE) return;
    const white = chess.turn() === 'w';
    const table = await tb(fen);
    if (table && ['win', 'loss', 'draw', 'cursed-win', 'blessed-loss'].includes(table.category)) {
      const cat = table.category;
      const result = cat === 'draw' || cat === 'cursed-win' || cat === 'blessed-loss' ? 'draw' : ((cat === 'win') === white ? 'white-winning' : 'black-winning');
      const want = fact.eval === 'equal' ? 'draw' : fact.eval;
      if (want !== result) error(`fact ${tag} is wrong: the tablebase says ${result}`);
      return;
    }
    const [l] = await analyse(fen, { depth: Math.max(DEPTH, 22), multipv: 1 });
    if (!l) { error(`fact ${tag}: no legal moves in this position`); return; }
    const cp = l.mate != null ? (l.mate > 0 ? 10000 : -10000) : l.cp;
    const w = white ? cp : -cp; // White's point of view
    const ok = {
      'white-winning': w >= 250, 'black-winning': w <= -250,
      'white-better': w >= 60, 'black-better': w <= -60,
      equal: Math.abs(w) <= 70, draw: Math.abs(w) <= 30,
    }[fact.eval];
    if (!ok) error(`fact ${tag} is wrong: engine says ${(w / 100).toFixed(2)} from White's side (best: ${pvToSan(fen, l.pv, 4).join(' ')})`);
  } else if ('attackers' in fact) {
    if (!isSquare(fact.attackers) || !['w', 'b'].includes(fact.by) || typeof fact.count !== 'number') { error(`fact ${tag}: use {"attackers":"f7","by":"w","count":2}`); return; }
    const n = chess.attackers(fact.attackers, fact.by).length;
    if (n !== fact.count) error(`fact ${tag} is wrong: ${fact.by} attacks ${fact.attackers} ${n} time(s): ${chess.attackers(fact.attackers, fact.by).join(',')}`);
  } else if ('undefended' in fact || 'hanging' in fact) {
    const sq = fact.undefended || fact.hanging;
    const p = isSquare(sq) && chess.get(sq);
    if (!p) { error(`fact ${tag}: no piece on ${sq}`); return; }
    const def = chess.attackers(sq, p.color);
    const att = chess.attackers(sq, other(p.color));
    if (def.length) error(`fact ${tag} is wrong: ${sq} is defended by ${def.join(',')}`);
    if ('hanging' in fact && !att.length) error(`fact ${tag} is wrong: nothing attacks ${sq}`);
  } else if ('defended' in fact) {
    const p = isSquare(fact.defended) && chess.get(fact.defended);
    if (!p) { error(`fact ${tag}: no piece on ${fact.defended}`); return; }
    if (!chess.attackers(fact.defended, p.color).length) error(`fact ${tag} is wrong: nothing defends ${fact.defended}`);
  } else if ('mate' in fact) {
    const mv = resolveSan(fen, fact.mate, 'fact mate');
    if (mv && !mv.mate) error(`fact ${tag} is wrong: ${fact.mate} is not checkmate`);
  } else if ('legal' in fact) {
    try { new Chess(fen).move(fact.legal); } catch { error(`fact ${tag} is wrong: ${fact.legal} is not legal`); }
  } else if ('illegal' in fact) {
    let legal = true;
    try { new Chess(fen).move(fact.illegal); } catch { legal = false; }
    if (legal) error(`fact ${tag} is wrong: ${fact.illegal} is legal`);
  } else if ('pinned' in fact) {
    if (!isSquare(fact.pinned) || !chess.get(fact.pinned)) { error(`fact ${tag}: no piece on ${fact.pinned}`); return; }
    if (!isPinned(chess, fact.pinned)) error(`fact ${tag} is wrong: the piece on ${fact.pinned} is not pinned to its king`);
  } else if ('isolated' in fact || 'doubled' in fact || 'passed' in fact) {
    const kind = 'isolated' in fact ? 'isolated' : 'doubled' in fact ? 'doubled' : 'passed';
    const sq = fact[kind];
    const p = isSquare(sq) && chess.get(sq);
    if (!p || p.type !== 'p') { error(`fact ${tag}: no pawn on ${sq}`); return; }
    const pawns = pieces(chess).filter((x) => x.type === 'p');
    const file = sq.charCodeAt(0), rank = +sq[1];
    const near = (x) => Math.abs(x.square.charCodeAt(0) - file) === 1;
    const same = (x) => x.square.charCodeAt(0) === file;
    const ahead = (x) => (p.color === 'w' ? +x.square[1] > rank : +x.square[1] < rank);
    const ok = kind === 'isolated' ? !pawns.some((x) => x.color === p.color && near(x))
      : kind === 'doubled' ? pawns.some((x) => x.color === p.color && same(x) && x.square !== sq)
      : !pawns.some((x) => x.color !== p.color && (near(x) || same(x)) && ahead(x));
    if (!ok) error(`fact ${tag} is wrong: the pawn on ${sq} is not ${kind}`);
  } else if ('openFile' in fact || 'halfOpenFile' in fact) {
    const f = fact.openFile || fact.halfOpenFile;
    if (!/^[a-h]$/.test(f)) { error(`fact ${tag}: file must be a letter a-h`); return; }
    const pawns = pieces(chess).filter((x) => x.type === 'p' && x.square[0] === f);
    if ('openFile' in fact) { if (pawns.length) error(`fact ${tag} is wrong: there are pawns on the ${f}-file (${pawns.map((x) => x.square).join(',')})`); }
    else {
      if (!['w', 'b'].includes(fact.for)) { error(`fact ${tag}: use {"halfOpenFile":"c","for":"w"} (the side with no pawn on the file)`); return; }
      if (pawns.some((x) => x.color === fact.for) || !pawns.some((x) => x.color !== fact.for)) error(`fact ${tag} is wrong: pawns on the ${f}-file: ${pawns.map((x) => x.color + x.square).join(',') || 'none'}`);
    }
  } else if ('outpost' in fact) {
    const sq = fact.outpost;
    if (!isSquare(sq) || !['w', 'b'].includes(fact.for)) { error(`fact ${tag}: use {"outpost":"d5","for":"w"}`); return; }
    const file = sq.charCodeAt(0), rank = +sq[1];
    const enemy = pieces(chess).filter((x) => x.type === 'p' && x.color !== fact.for && Math.abs(x.square.charCodeAt(0) - file) === 1);
    const canHit = enemy.filter((x) => (fact.for === 'w' ? +x.square[1] > rank : +x.square[1] < rank));
    if (canHit.length) error(`fact ${tag} is wrong: an enemy pawn can still attack ${sq} (${canHit.map((x) => x.square).join(',')})`);
    const guard = chess.attackers(sq, fact.for).filter((a) => chess.get(a).type === 'p');
    if (!guard.length) error(`fact ${tag} is wrong: no ${fact.for === 'w' ? 'white' : 'black'} pawn protects ${sq}`);
  } else if ('piece' in fact) {
    const p = isSquare(fact.on) && chess.get(fact.on);
    const got = p ? (p.color === 'w' ? p.type.toUpperCase() : p.type) : 'empty';
    if (got !== fact.piece) error(`fact ${tag} is wrong: ${fact.on} holds ${got}`);
  } else {
    error(`unknown fact ${tag}`);
  }
}

// ---------------------------------------------------------------- step checks
async function checkMove(step) {
  checkText('prompt', step.prompt, { max: 30 });
  checkText('hint', step.hint, { max: 30 });
  checkText('explain', step.explain, { max: 60 });
  if (step.text) checkText('text', step.text, { max: 60, required: false });
  if (!Array.isArray(step.line) || !step.line.length) { error('line must be a non-empty array of moves'); return; }
  if (step.line.length % 2 === 0) error("line must end with the player's move (odd number of moves)");
  if (step.line.length > 9) error('line is too long; keep exercises to 5 player moves at most');
  for (const [san, msg] of Object.entries(step.wrong || {})) checkText(`wrong["${san}"]`, msg, { max: 40 });

  const chess = loadFen(step.fen);
  const alsoGood = new Set(step.alsoGood || []);
  const allowWeak = new Set(step.allowWeak || []);
  const alsoGoodSeen = new Set();
  const engineOn = USE_ENGINE && step.engine !== false;
  if (step.engine === false) {
    if (!step.engineNote) error('"engine": false needs an "engineNote" explaining why the engine check is skipped');
    else warn(`engine check skipped: ${step.engineNote}`);
  }
  const shown = [];

  for (let i = 0; i < step.line.length; i++) {
    const fen = chess.fen();
    const el = step.line[i];
    const player = i % 2 === 0;
    if (player) {
      const alts = Array.isArray(el) ? el : [el];
      if (!alts.length || alts.some((a) => typeof a !== 'string')) { error(`line[${i}] must be a move or a list of moves`); return; }
      const resolved = alts.map((a) => resolveSan(fen, a, `line[${i}]`));
      if (resolved.some((r) => !r)) return;
      const accepted = new Set(resolved.map((r) => r.uci));
      const canon = resolved[0];
      if (i === 0) {
        for (const san of Object.keys(step.wrong || {})) {
          const r = resolveSan(fen, san, 'wrong');
          if (r && accepted.has(r.uci)) error(`wrong["${san}"] is one of the accepted answers`);
        }
      }
      if (engineOn) {
        const legalCount = chess.moves().length;
        const lines = await analyse(fen, { multipv: Math.min(6, legalCount) });
        const best = lines[0];
        const sanOf = (uci) => pvToSan(fen, [uci])[0];
        const c = await scoreOf(fen, canon.uci, lines);
        if (winPercent(best) - winPercent(c) > 6) {
          error(`line[${i}] ${canon.san} (${describe(c)}) is not the best move. Engine prefers ${sanOf(best.move)} (${describe(best)}): ${numbered(fen, pvToSan(fen, best.pv, 6))}`);
        } else if (best.mate > 0 && best.mate <= 4 && !(c.mate > 0 && c.mate <= best.mate) && !canon.mate) {
          error(`line[${i}] ${canon.san}: there is a quicker forced mate with ${sanOf(best.move)} (mate in ${best.mate}): ${numbered(fen, pvToSan(fen, best.pv, 8))}`);
        }
        for (const r of resolved.slice(1)) {
          const s = await scoreOf(fen, r.uci, lines);
          if (winPercent(best) - winPercent(s) > 6) error(`line[${i}] alternative ${r.san} (${describe(s)}) is clearly worse than the best move ${sanOf(best.move)} (${describe(best)})`);
        }
        for (const l of lines) {
          if (accepted.has(l.move)) continue;
          const san = sanOf(l.move);
          if (winPercent(c) - winPercent(l) < 12) {
            if (alsoGood.has(san)) alsoGoodSeen.add(san);
            else error(`line[${i}]: ${san} (${describe(l)}) is about as good as ${canon.san} (${describe(c)}). Pick a position where the answer is clearly best, or accept it in the line, or list it in "alsoGood". Engine line: ${numbered(fen, pvToSan(fen, l.pv, 6))}`);
          }
        }
        for (const san of alsoGood) {
          let r = null;
          try { r = new Chess(fen).move(san); } catch {}
          if (!r || r.san !== san) continue;
          alsoGoodSeen.add(san);
          const s = await scoreOf(fen, uciOf(r), lines);
          if (winPercent(best) - winPercent(s) > 20) error(`alsoGood move ${san} (${describe(s)}) is actually much worse than ${sanOf(best.move)} (${describe(best)})`);
        }
        shown.push(`${canon.san} [${describe(c)}]`);
      } else shown.push(canon.san);
      // every alternative except the first must leave the rest of the line playable
      if (i < step.line.length - 1) {
        for (const r of resolved.slice(1)) {
          const c2 = new Chess(r.fenAfter);
          try { for (const rest of step.line.slice(i + 1)) c2.move(Array.isArray(rest) ? rest[0] : rest); }
          catch { error(`line[${i}] alternative ${r.san}: the rest of the line cannot be played after it. Alternatives are only allowed when the line continues the same way (or on the last move)`); }
        }
      }
      chess.move(canon.san);
    } else {
      if (typeof el !== 'string') { error(`line[${i}] (opponent reply) must be a single move`); return; }
      const r = resolveSan(fen, el, `line[${i}]`);
      if (!r) return;
      if (engineOn) {
        const [best] = await analyse(fen, { multipv: 1 });
        const s = await scoreOf(fen, r.uci, [best]);
        if (winPercent(best) > 12 && winPercent(best) - winPercent(s) > 15 && !allowWeak.has(r.san)) {
          error(`line[${i}] opponent reply ${r.san} (${describe(s)} for them) is weak; the best defence is ${pvToSan(fen, [best.move])[0]} (${describe(best)} for them). Use the best defence, or list "${r.san}" in "allowWeak" if the text explains it is a mistake`);
        }
      }
      shown.push(r.san);
      chess.move(r.san);
    }
  }
  for (const san of alsoGood) if (!alsoGoodSeen.has(san) && engineOn) error(`alsoGood move ${san} is never legal at one of the player's turns`);
  out(`   line: ${shown.join('  ')}${chess.isCheckmate() ? '  (checkmate)' : ''}`);
  if (step.alsoGood) out(`   alsoGood: ${step.alsoGood.join(', ')}`);
  if (step.allowWeak) out(`   allowWeak: ${step.allowWeak.join(', ')}`);
  out(`   hint: ${step.hint}`);
  out(`   explain: ${step.explain}`);
  for (const [san, msg] of Object.entries(step.wrong || {})) out(`   if ${san}: ${msg}`);
}

async function checkWatch(step) {
  checkText('text', step.text);
  if (!Array.isArray(step.moves) || step.moves.length < 1) { error('watch needs a "moves" array'); return; }
  if (step.moves.length > 16) error('watch has too many moves; keep it to 16 or fewer');
  const chess = loadFen(step.fen);
  const sans = [];
  for (let i = 0; i < step.moves.length; i++) {
    const r = resolveSan(chess.fen(), step.moves[i], `moves[${i}]`);
    if (!r) return;
    chess.move(r.san);
    sans.push(r.san);
  }
  const notes = step.notes || {};
  if (Array.isArray(notes) || typeof notes !== 'object') { error('notes must be an object like {"0": "comment after the first move"}'); return; }
  for (const [k, v] of Object.entries(notes)) {
    if (!/^\d+$/.test(k) || +k >= step.moves.length) error(`notes key "${k}" must be a move index from 0 to ${step.moves.length - 1}`);
    checkText(`notes[${k}]`, v, { max: 45 });
  }
  out(`   moves: ${numbered(step.fen, sans)}`);
  for (const [k, v] of Object.entries(notes)) out(`   after ${sans[+k]}: ${v}`);
}

async function checkChoice(step, margin = 6) {
  checkText('question', step.question, { max: 40 });
  if (step.text) checkText('text', step.text, { max: 60, required: false });
  if (!Array.isArray(step.options) || step.options.length < 2 || step.options.length > 4) { error('choice needs 2 to 4 options'); return; }
  if (step.options.filter((o) => o.correct === true).length !== 1) error('exactly one option must have "correct": true');
  const withMoves = step.options.filter((o) => o.move);
  const scored = [];
  for (const [i, o] of step.options.entries()) {
    checkText(`options[${i}].text`, o.text, { max: 20 });
    checkText(`options[${i}].why`, o.why, { max: 45 });
    if (o.move) {
      const r = resolveSan(step.fen, o.move, `options[${i}].move`);
      if (r && USE_ENGINE && !step.concept) {
        const [l] = await analyse(step.fen, { multipv: 1, searchmoves: [r.uci] });
        scored.push({ o, l });
      }
    }
    out(`   ${o.correct ? '(*)' : '( )'} ${o.text}${o.move ? `  [${o.move}]` : ''}\n        ${o.why}`);
  }
  if (withMoves.length && withMoves.length !== step.options.length) warn('some options have a "move" and some do not');
  if (scored.length && !step.concept) {
    const right = scored.find((s) => s.o.correct);
    if (right) {
      const [best] = await analyse(step.fen, { multipv: 1 });
      if (winPercent(best) - winPercent(right.l) > 8) error(`the correct option ${right.o.move} (${describe(right.l)}) is clearly worse than the engine's ${pvToSan(step.fen, [best.move])[0]} (${describe(best)})`);
      for (const s of scored) {
        if (s === right) continue;
        if (winPercent(right.l) - winPercent(s.l) < margin) error(`option ${s.o.move} (${describe(s.l)}) is not clearly worse than the correct ${right.o.move} (${describe(right.l)}). Choose clearer options, or set "concept": true if the question is about an idea and not about move quality`);
      }
      out(`   engine: ${scored.map((s) => `${s.o.move} ${describe(s.l)}`).join(', ')}`);
    }
  }
}

async function checkSquares(step) {
  checkText('prompt', step.prompt, { max: 30 });
  checkText('explain', step.explain, { max: 60 });
  if (!Array.isArray(step.targets) || !step.targets.length || step.targets.some((t) => !isSquare(t))) { error('squares needs a "targets" list of squares'); return; }
  if (new Set(step.targets).size !== step.targets.length) error('targets has duplicates');
  if (step.targets.length > 8) error('too many targets; 8 at most');
  out(`   targets: ${step.targets.join(', ')}`);
  out(`   explain: ${step.explain}`);
}

async function checkStep(step, i, track) {
  if (!STEP_TYPES.includes(step.type)) { error(`unknown step type "${step.type}"`); return; }
  let chess;
  try { chess = loadFen(step.fen); } catch (e) { error(e.message); return; }
  if (step.title) checkText('title', step.title, { max: 8 });
  checkAnnotations(step);
  const orient = step.orientation ? step.orientation[0] : (['move'].includes(step.type) ? chess.turn() : 'w');
  out(`\n── step ${i + 1}: ${step.type}${step.title ? ` · ${step.title}` : ''}   (${chess.turn() === 'w' ? 'White' : 'Black'} to move)`);
  out(ascii(chess, orient).split('\n').map((l) => '      ' + l).join('\n'));
  out(`   fen: ${step.fen}`);
  if (step.arrows?.length) out(`   arrows: ${step.arrows.join(' ')}`);
  if (step.marks?.length) out(`   marks: ${step.marks.join(' ')}`);
  if (step.text) out(`   “${step.text}”`);
  if (step.prompt || step.question) out(`   TASK: ${step.prompt || step.question}`);
  if (step.type === 'show') checkText('text', step.text);
  else if (step.type === 'watch') await checkWatch(step);
  else if (step.type === 'move') await checkMove(step);
  else if (step.type === 'choice') await checkChoice(step, track === 'strategy' || track === 'openings' ? 4 : 6);
  else if (step.type === 'squares') await checkSquares(step);
  for (const f of step.facts || []) { out(`   fact: ${JSON.stringify(f)}`); await checkFact(f, step.fen); }
  const known = new Set(['type', 'part', 'fen', 'title', 'text', 'arrows', 'marks', 'orientation', 'facts', 'moves', 'notes', 'prompt', 'line', 'hint', 'explain', 'wrong', 'alsoGood', 'allowWeak', 'engine', 'engineNote', 'question', 'options', 'concept', 'targets']);
  for (const k of Object.keys(step)) if (!known.has(k)) error(`unknown field "${k}"`);
}

/** A lesson is split into named parts. Each part teaches first (show or watch), then asks. */
function checkParts(steps) {
  const teaches = (s) => s?.type === 'show' || s?.type === 'watch';
  if (!steps[0]?.part) error('the first step must start a part: give it a "part" name');
  const starts = steps.map((s, i) => (s.part ? i : -1)).filter((i) => i >= 0);
  if (starts.length < 3 || starts.length > 5) error(`a lesson needs 3 to 5 parts (has ${starts.length})`);
  const names = new Set();
  starts.forEach((at, k) => {
    const name = steps[at].part, end = starts[k + 1] ?? steps.length, last = k === starts.length - 1;
    const where = `part "${name}"`;
    if (typeof name !== 'string' || name.trim().split(/\s+/).length > 5) error(`${where}: a part name is 5 words at most`);
    if (names.has(name)) error(`${where}: used twice`);
    names.add(name);
    if (end - at > 5) error(`${where}: has ${end - at} steps; 5 at most, so split it`);
    if (!last && end - at < 2) error(`${where}: needs at least one exercise after the teaching step`);
    if (!teaches(steps[at]) && !(last && k > 0)) error(`${where}: must open with a show or watch step that teaches the idea before any exercise (only the last part may be exercises alone)`);
    if (!steps.slice(at, end).some((s) => !teaches(s))) error(`${where}: has no exercise`);
  });
}

async function checkLesson(file) {
  const id = basename(file, '.json');
  current = id;
  let lesson;
  try { lesson = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { error(`not valid JSON: ${e.message}`); return; }
  out(`\n════════════════════════════════════════\n${lesson.title}  (${lesson.track}/${id})\n${lesson.blurb}\n\n   intro: ${lesson.intro ?? '(missing)'}`);
  if (lesson.id !== id) error(`"id" must match the file name (${id})`);
  if (!TRACKS.includes(lesson.track)) error(`track must be one of ${TRACKS.join(', ')}`);
  checkText('title', lesson.title, { max: 6 });
  checkText('blurb', lesson.blurb, { max: 18 });
  checkText('intro', lesson.intro, { max: 50 });
  if (!Array.isArray(lesson.practice)) error('"practice" must be a list of practice theme keys (can be empty)');
  else for (const p of lesson.practice) if (!THEME_KEYS.has(p)) error(`unknown practice theme "${p}". Known: ${[...THEME_KEYS].join(', ')}`);
  if (!Array.isArray(lesson.takeaways) || lesson.takeaways.length < 2 || lesson.takeaways.length > 4) error('"takeaways" must have 2 to 4 short points');
  else lesson.takeaways.forEach((t, i) => checkText(`takeaways[${i}]`, t, { max: 22 }));
  if (!Array.isArray(lesson.steps)) { error('"steps" must be an array'); return; }
  if (lesson.steps.length < 10 || lesson.steps.length > 16) error(`a lesson needs 10 to 16 steps (has ${lesson.steps.length})`);
  const count = (t) => lesson.steps.filter((s) => s.type === t).length;
  const interactive = count('move') + count('choice') + count('squares');
  if (interactive < Math.ceil(lesson.steps.length / 2)) error(`at least half the steps must be interactive (move, choice or squares); ${interactive} of ${lesson.steps.length} are`);
  const minMoves = { tactics: 3, endgames: 3, openings: 2, strategy: 1 }[lesson.track] ?? 3;
  if (count('move') < minMoves) error(`a ${lesson.track} lesson needs at least ${minMoves} "move" exercise(s) (has ${count('move')})`);
  const teaching = count('show') + count('watch');
  if (teaching < 3) error(`a lesson needs at least 3 teaching steps (show or watch); it has ${teaching}`);
  checkParts(lesson.steps);
  const fens = new Set();
  for (const [i, step] of lesson.steps.entries()) {
    current = `${id} step ${i + 1} (${step.type})`;
    if (step.part) out(`\n━━ PART: ${step.part} ━━`);
    await checkStep(step, i, lesson.track);
    if (['move', 'choice', 'squares'].includes(step.type)) {
      if (fens.has(step.fen)) warn('this exact position is already used by an earlier exercise in the lesson');
      fens.add(step.fen);
    }
  }
  current = id;
  out(`\n   takeaways:\n${(lesson.takeaways || []).map((t) => '    • ' + t).join('\n')}`);
  for (const k of Object.keys(lesson)) if (!['id', 'track', 'title', 'blurb', 'intro', 'practice', 'steps', 'takeaways'].includes(k)) error(`unknown field "${k}"`);
}

// ---------------------------------------------------------------- main
const files = (names.length ? names.map((n) => (n.endsWith('.json') ? n : join(LESSON_DIR, `${n}.json`))) : readdirSync(LESSON_DIR).filter((f) => f.endsWith('.json') && f !== 'index.json').sort().map((f) => join(LESSON_DIR, f)));
for (const f of files) {
  if (!existsSync(f)) { current = f; error('file not found'); continue; }
  try { await checkLesson(f); } catch (e) { error(`validator crashed: ${e.stack}`); }
  saveCache();
}
if (engine) engine.quit();

const errors = problems.filter((p) => p.level === 'ERROR');
const warnings = problems.filter((p) => p.level === 'warn');
if (problems.length) console.log('');
for (const p of problems) console.log(`${p.level}  ${p.where}: ${p.msg}`);
console.log(`\n${files.length} lesson(s) checked${USE_ENGINE ? ` with engine at depth ${DEPTH}` : ' (no engine)'}: ${errors.length} error(s), ${warnings.length} warning(s)`);
process.exit(errors.length ? 1 : 0);
