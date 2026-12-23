// The chessboard: draws a position, animates changes, and reports taps and drags.
// It knows nothing about the rules; the caller says which moves are allowed.
import { PIECE_SPRITE } from './pieces.js';

const FILES = 'abcdefgh';
const SVG = 'http://www.w3.org/2000/svg';
const ARROW_COLOURS = ['green', 'red', 'blue', 'yellow'];

export function ensureSprite() {
  if (document.getElementById('piece-sprite')) return;
  const holder = document.createElement('div');
  holder.id = 'piece-sprite';
  holder.innerHTML = PIECE_SPRITE;
  document.body.prepend(holder);
}

/** "wk" style piece codes by square, from the board part of a FEN. */
export function fenToMap(fen) {
  const map = new Map();
  const rows = fen.split(' ')[0].split('/');
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      const colour = ch === ch.toUpperCase() ? 'w' : 'b';
      map.set(FILES[f] + (8 - r), colour + ch.toLowerCase());
      f++;
    }
  });
  return map;
}

export function pieceSvg(code) {
  return `<svg viewBox="0 0 34 34" aria-hidden="true"><use href="#${code}"/></svg>`;
}

const PIECE_NAMES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

export class Board {
  constructor(root) {
    ensureSprite();
    this.root = root;
    root.classList.add('board');
    this.orientation = 'w';
    this.pieces = new Map();      // square -> { code, el }
    this.dests = null;            // Map(from -> Set(to)) when the player may move
    this.selectMode = false;      // tap-a-square mode
    this.selected = null;
    this.lastMove = null;
    this.check = null;
    this.marks = [];
    this.arrows = [];
    this.flashes = new Map();
    this.onMove = null;           // (from, to, promotion) => void
    this.onSquare = null;         // (square) => void
    this.drag = null;
    this.skipAnimation = false;

    root.innerHTML = '';
    this.squaresEl = this._layer('board-squares');
    this.overlayEl = this._layer('board-overlay');
    this.piecesEl = this._layer('board-pieces');
    this.arrowsEl = document.createElementNS(SVG, 'svg');
    this.arrowsEl.setAttribute('class', 'board-arrows');
    this.arrowsEl.setAttribute('viewBox', '0 0 8 8');
    this.arrowsEl.setAttribute('aria-hidden', 'true');
    root.append(this.arrowsEl);
    this.promoEl = this._layer('board-promo');
    this.promoEl.hidden = true;
    root.dataset.orientation = this.orientation;
    this._drawSquares();

    root.addEventListener('pointerdown', (e) => this._down(e));
    root.addEventListener('pointermove', (e) => this._moveDrag(e));
    root.addEventListener('pointerup', (e) => this._up(e));
    root.addEventListener('pointercancel', () => this._cancelDrag());
    root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ------------------------------------------------------------ public API
  setOrientation(colour) {
    const o = colour === 'b' || colour === 'black' ? 'b' : 'w';
    if (o === this.orientation) return;
    this.orientation = o;
    this.root.dataset.orientation = o;
    this._drawSquares();
    for (const [sq, p] of this.pieces) this._place(p.el, sq);
    this._drawOverlay();
    this._drawArrows();
  }

  setPosition(fen, { animate = true } = {}) {
    const next = fenToMap(fen);
    const useAnim = animate && !this.skipAnimation && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.skipAnimation = false;
    const keep = new Map();
    const free = [];
    for (const [sq, p] of this.pieces) {
      if (next.get(sq) === p.code) keep.set(sq, p); else free.push([sq, p]);
    }
    for (const [sq, code] of next) {
      if (keep.has(sq)) continue;
      let best = -1, bestDist = Infinity;
      free.forEach(([from, p], i) => {
        if (p.code !== code) return;
        const d = Math.abs(from.charCodeAt(0) - sq.charCodeAt(0)) + Math.abs(+from[1] - +sq[1]);
        if (d < bestDist) { bestDist = d; best = i; }
      });
      if (best >= 0) {
        const [, p] = free.splice(best, 1)[0];
        p.el.classList.toggle('no-anim', !useAnim);
        p.el.classList.add('moving');
        this._place(p.el, sq);
        setTimeout(() => p.el.classList.remove('moving', 'no-anim'), 260);
        keep.set(sq, p);
      } else {
        const el = document.createElement('div');
        el.className = 'piece no-anim';
        el.innerHTML = pieceSvg(code);
        this._place(el, sq);
        this.piecesEl.append(el);
        requestAnimationFrame(() => el.classList.remove('no-anim'));
        keep.set(sq, { code, el });
      }
    }
    for (const [, p] of free) {
      if (useAnim) { p.el.classList.add('leaving'); setTimeout(() => p.el.remove(), 200); }
      else p.el.remove();
    }
    this.pieces = keep;
    this.selected = null;
    this._drawOverlay();
    this.root.setAttribute('aria-label', this._describe());
  }

  /** Allow the player to move: dests is Map(from -> iterable of to). Pass null to lock the board. */
  setMovable(dests) {
    this.dests = dests && dests.size ? new Map([...dests].map(([k, v]) => [k, new Set(v)])) : null;
    this.selected = null;
    this._interactive();
    this._drawOverlay();
  }

  setSelectMode(on) { this.selectMode = !!on; this._interactive(); }
  setLastMove(move) { this.lastMove = move || null; this._drawOverlay(); }
  setCheck(square) { this.check = square || null; this._drawOverlay(); }
  setMarks(marks) { this.marks = (marks || []).map(parseMark); this._drawOverlay(); }
  setArrows(arrows) { this.arrows = (arrows || []).map(parseArrow); this._drawArrows(); }

  flash(square, kind, ms = 700) {
    this.flashes.set(square, kind);
    this._drawOverlay();
    setTimeout(() => { if (this.flashes.get(square) === kind) { this.flashes.delete(square); this._drawOverlay(); } }, ms);
  }

  clearAnnotations() { this.marks = []; this.arrows = []; this.flashes.clear(); this._drawOverlay(); this._drawArrows(); }

  // ------------------------------------------------------------ drawing
  _layer(cls) { const el = document.createElement('div'); el.className = cls; this.root.append(el); return el; }

  _xy(square) {
    const f = FILES.indexOf(square[0]), r = +square[1] - 1;
    return this.orientation === 'w' ? [f, 7 - r] : [7 - f, r];
  }

  _place(el, square) {
    const [x, y] = this._xy(square);
    el.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  _drawSquares() {
    let html = '';
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const f = this.orientation === 'w' ? x : 7 - x;
        const r = this.orientation === 'w' ? 7 - y : y;
        const dark = (f + r) % 2 === 0;
        let labels = '';
        if (x === 0) labels += `<span class="coord rank">${r + 1}</span>`;
        if (y === 7) labels += `<span class="coord file">${FILES[f]}</span>`;
        html += `<div class="sq ${dark ? 'dark' : 'light'}">${labels}</div>`;
      }
    }
    this.squaresEl.innerHTML = html;
  }

  _drawOverlay() {
    const items = [];
    const add = (sq, cls) => { const [x, y] = this._xy(sq); items.push(`<div class="ov ${cls}" style="transform:translate(${x * 100}%,${y * 100}%)"></div>`); };
    if (this.lastMove) for (const sq of this.lastMove) add(sq, 'last');
    for (const m of this.marks) add(m.square, `mark mark-${m.colour}`);
    if (this.check) add(this.check, 'check');
    if (this.selected) {
      add(this.selected, 'selected');
      for (const to of this.dests?.get(this.selected) || []) add(to, this.pieces.has(to) ? 'dest capture' : 'dest');
    }
    for (const [sq, kind] of this.flashes) add(sq, `flash flash-${kind}`);
    this.overlayEl.innerHTML = items.join('');
  }

  _drawArrows() {
    const defs = ARROW_COLOURS.map((c) => `<marker id="ah-${c}" viewBox="0 0 4 4" markerWidth="2.6" markerHeight="2.6" refX="2.2" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 Z" class="arrow-head arrow-${c}"/></marker>`).join('');
    const lines = this.arrows.map((a) => {
      const [x1, y1] = this._xy(a.from), [x2, y2] = this._xy(a.to);
      const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
      const sx = x1 + 0.5 + (dx / len) * 0.3, sy = y1 + 0.5 + (dy / len) * 0.3;
      const ex = x2 + 0.5 - (dx / len) * 0.32, ey = y2 + 0.5 - (dy / len) * 0.32;
      return `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" class="arrow arrow-${a.colour}" marker-end="url(#ah-${a.colour})"/>`;
    }).join('');
    this.arrowsEl.innerHTML = `<defs>${defs}</defs>${lines}`;
  }

  _interactive() { this.root.classList.toggle('interactive', !!this.dests || this.selectMode); }

  _describe() {
    const list = [...this.pieces].map(([sq, p]) => `${p.code[0] === 'w' ? 'White' : 'Black'} ${PIECE_NAMES[p.code[1]]} ${sq}`);
    return `Chessboard. ${list.join(', ')}.`;
  }

  // ------------------------------------------------------------ input
  _squareAt(e) {
    const rect = this.root.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * 8);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    const f = this.orientation === 'w' ? x : 7 - x;
    const r = this.orientation === 'w' ? 7 - y : y;
    return FILES[f] + (r + 1);
  }

  _down(e) {
    if (!this.promoEl.hidden) return;
    if (e.button != null && e.button > 0) return;
    const sq = this._squareAt(e);
    if (!sq) return;
    if (this.selectMode) { this.onSquare?.(sq); return; }
    if (!this.dests) return;
    e.preventDefault();
    if (this.selected && this.dests.get(this.selected)?.has(sq)) { this._tryMove(this.selected, sq, false); return; }
    if (this.dests.has(sq)) {
      const wasSelected = this.selected === sq;
      this.selected = sq;
      this._drawOverlay();
      const p = this.pieces.get(sq);
      this.drag = { from: sq, el: p.el, x: e.clientX, y: e.clientY, moved: false, wasSelected, id: e.pointerId };
      try { this.root.setPointerCapture(e.pointerId); } catch {}
    } else {
      this.selected = null;
      this._drawOverlay();
    }
  }

  _moveDrag(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
    d.moved = true;
    const rect = this.root.getBoundingClientRect();
    const size = rect.width / 8;
    d.el.classList.add('dragging');
    d.el.style.transform = `translate(${e.clientX - rect.left - size / 2}px, ${e.clientY - rect.top - size / 2}px) scale(1.15)`;
  }

  _up(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    try { this.root.releasePointerCapture(e.pointerId); } catch {}
    if (!d.moved) {
      if (d.wasSelected) { this.selected = null; this._drawOverlay(); }
      return;
    }
    d.el.classList.remove('dragging');
    const to = this._squareAt(e);
    if (to && to !== d.from && this.dests?.get(d.from)?.has(to)) {
      d.el.classList.add('no-anim');
      this._place(d.el, to);
      requestAnimationFrame(() => d.el.classList.remove('no-anim'));
      this._tryMove(d.from, to, true);
    } else {
      this._place(d.el, d.from);
    }
  }

  _cancelDrag() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    d.el.classList.remove('dragging');
    this._place(d.el, d.from);
  }

  _tryMove(from, to, dragged) {
    const p = this.pieces.get(from);
    const lastRank = p.code[0] === 'w' ? '8' : '1';
    const finish = (promotion) => {
      this.selected = null;
      this._drawOverlay();
      this.skipAnimation = dragged;
      this.onMove?.(from, to, promotion);
      this.skipAnimation = false;
    };
    if (p.code[1] === 'p' && to[1] === lastRank) this._askPromotion(p.code[0], finish, () => { this._place(p.el, from); this.selected = null; this._drawOverlay(); });
    else finish(undefined);
  }

  _askPromotion(colour, done, cancel) {
    this.promoEl.hidden = false;
    this.promoEl.innerHTML = `<div class="promo-box" role="dialog" aria-label="Choose a piece">
      <p>Promote to</p>
      <div class="promo-row">${['q', 'n', 'r', 'b'].map((t) => `<button type="button" data-piece="${t}" aria-label="${PIECE_NAMES[t]}">${pieceSvg(colour + t)}</button>`).join('')}</div>
      <button type="button" class="promo-cancel" data-cancel>Cancel</button>
    </div>`;
    const close = () => { this.promoEl.hidden = true; this.promoEl.innerHTML = ''; };
    this.promoEl.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      close();
      if (b.dataset.piece) done(b.dataset.piece); else cancel();
    };
    this.promoEl.querySelector('button')?.focus();
  }
}

function parseArrow(a) {
  const [sq, colour] = a.split(':');
  return { from: sq.slice(0, 2), to: sq.slice(2, 4), colour: ARROW_COLOURS.includes(colour) ? colour : 'green' };
}
function parseMark(m) {
  const [square, colour] = m.split(':');
  return { square, colour: ARROW_COLOURS.includes(colour) ? colour : 'yellow' };
}
