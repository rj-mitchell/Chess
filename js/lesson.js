// Lesson player: walks through the steps of one lesson.
import { Chess } from './vendor/chess.js';
import { Board } from './board.js';
import { Exercise, showPosition } from './exercise.js';
import { store } from './store.js';
import { h, append, rich, say, loadJson, escapeHtml } from './util.js';

const INTERACTIVE = new Set(['move', 'choice', 'squares']);
const KIND = { show: 'Learn', watch: 'Watch', move: 'Your turn', choice: 'Question', squares: 'Find it' };

/** Split the steps into the lesson's named parts: [{ name, start, end }]. */
export function lessonParts(steps) {
  const parts = [];
  steps.forEach((s, i) => {
    if (s.part || i === 0) parts.push({ name: s.part || '', start: i, end: steps.length });
    if (parts.length > 1 && parts[parts.length - 1].start === i) parts[parts.length - 2].end = i;
  });
  return parts;
}

export async function lessonView(root, id) {
  const [lesson, index, puzzles] = await Promise.all([
    loadJson(`data/lessons/${id}.json`),
    loadJson('data/lessons/index.json'),
    loadJson('data/puzzles/index.json').catch(() => ({ themes: [] })),
  ]);
  const track = index.tracks.find((t) => t.lessons.some((l) => l.id === id)) || index.tracks[0];
  const order = track.lessons.map((l) => l.id);
  const nextLesson = track.lessons[order.indexOf(id) + 1] || null;

  const total = lesson.steps.length;
  const parts = lessonParts(lesson.steps);
  const partOf = (i) => parts.findIndex((p) => i >= p.start && i < p.end);
  const results = new Array(total).fill(null); // true = solved first time, false = needed help
  let at = Math.min(store.lesson(id).at || 0, total - 1);
  let active = null; // { destroy() } for the current step

  root.innerHTML = '';
  root.className = `view play track-${track.key}`;
  const bar = h('div.steps-bar', { role: 'progressbar', 'aria-valuemin': 1, 'aria-valuemax': total });
  const head = h('header.play-head',
    h('a.back', { href: `#track-${track.key}`, 'aria-label': `Back to ${track.name}` }, h('span.back-arrow', { 'aria-hidden': 'true' }, '←'), track.name),
    h('div.play-title', lesson.title),
    bar);
  const boardEl = h('div');
  const boardWrap = h('div.play-board', boardEl);
  const body = h('div.panel-body');
  const actions = h('div.panel-actions');
  const panel = h('section.play-panel', { 'aria-live': 'polite' }, body, actions);
  append(root, head, boardWrap, panel);
  const board = new Board(boardEl);

  const nextBtn = h('button.btn.primary', { type: 'button', onclick: () => go(at + 1) }, 'Continue');

  function drawBar() {
    bar.innerHTML = '';
    bar.setAttribute('aria-valuenow', at + 1);
    bar.setAttribute('aria-label', `Step ${at + 1} of ${total}`);
    for (const p of parts) {
      const group = h('span.seg-group', { style: `flex-grow:${p.end - p.start}` });
      for (let i = p.start; i < p.end; i++) group.append(h(`span.seg${i < at ? '.done' : i === at ? '.now' : ''}`));
      bar.append(group);
    }
  }

  /** Opening page: what the lesson is about and how it is laid out. */
  function intro() {
    active?.destroy?.();
    active = null;
    root.className = `view lesson-intro track-${track.key}`;
    root.innerHTML = '';
    const number = order.indexOf(id) + 1;
    const start = h('button.btn.primary', { type: 'button', onclick: () => { mountPlayer(); go(0); } }, 'Start lesson');
    append(root,
      h('header.play-head', h('a.back', { href: `#track-${track.key}` }, h('span.back-arrow', { 'aria-hidden': 'true' }, '←'), track.name)),
      h('section.intro-card',
        h('p.eyebrow', `${track.name} · Lesson ${number} of ${order.length}`),
        h('h1', lesson.title),
        h('div.prose', { html: rich(lesson.intro || lesson.blurb) }),
        parts.length > 1 ? [
          h('h2', 'In this lesson'),
          h('ol.parts-list', parts.map((p) => h('li', p.name))),
        ] : null,
        h('p.intro-meta', `${total} steps · about ${Math.max(4, Math.round(total * 0.8))} minutes`),
        h('div.finish-actions', start),
      ),
    );
    window.scrollTo(0, 0);
    start.focus({ preventScroll: true });
  }

  function mountPlayer() {
    root.className = `view play track-${track.key}`;
    root.innerHTML = '';
    append(root, head, boardWrap, panel);
  }

  function go(i) {
    active?.destroy?.();
    active = null;
    if (i >= total) { finish(); return; }
    at = i;
    store.saveLessonStep(id, at);
    drawBar();
    const step = lesson.steps[at];
    board.clearAnnotations();
    board.setSelectMode(false);
    board.setMovable(null);
    board.onMove = null;
    board.onSquare = null;
    body.innerHTML = '';
    actions.innerHTML = '';
    nextBtn.disabled = INTERACTIVE.has(step.type);
    nextBtn.textContent = at === total - 1 ? 'Finish lesson' : 'Continue';
    const ctx = {
      step, board, body, actions, nextBtn,
      done(clean) {
        if (results[at] == null) results[at] = clean;
        nextBtn.disabled = false;
        nextBtn.focus({ preventScroll: true });
      },
    };
    const k = partOf(at);
    body.append(h('p.step-count',
      parts.length > 1 ? h('span.part-name', `Part ${k + 1} · ${parts[k].name}`) : null,
      h('span.step-no', `Step ${at + 1} of ${total}`)));
    body.append(h('h2.step-title', h(`span.kind.kind-${step.type}`, KIND[step.type]), step.title ? h('span', step.title) : null));
    active = STEP[step.type](ctx);
    panel.scrollTop = 0;
  }

  function finish() {
    const interactive = lesson.steps.map((s, i) => (INTERACTIVE.has(s.type) ? i : -1)).filter((i) => i >= 0);
    const answered = interactive.filter((i) => results[i] != null);
    const clean = answered.filter((i) => results[i] === true).length;
    const percent = answered.length ? Math.round((clean / answered.length) * 100) : 100;
    store.finishLesson(id, percent);
    root.className = `view finish track-${track.key}`;
    root.innerHTML = '';
    const themes = (lesson.practice || []).map((k) => puzzles.themes.find((t) => t.key === k)).filter(Boolean);
    const verdict = percent === 100 ? 'Every answer right first time.' : percent >= 70 ? 'Strong work.' : 'Done. A second run will make it stick.';
    append(root, 
      h('header.play-head', h('a.back', { href: `#track-${track.key}` }, h('span.back-arrow', { 'aria-hidden': 'true' }, '←'), track.name)),
      h('section.finish-card',
        h('p.eyebrow', 'Lesson complete'),
        h('h1', lesson.title),
        h('p.score', h('strong', `${clean} of ${answered.length}`), ' right first time. ', verdict),
        h('h2', 'Remember'),
        h('ul.takeaways', lesson.takeaways.map((t) => h('li', t))),
        h('div.finish-actions',
          nextLesson ? h('a.btn.primary', { href: `#lesson-${nextLesson.id}` }, `Next lesson: ${nextLesson.title}`) : h('a.btn.primary', { href: '#home' }, 'Back to the course'),
          themes.length ? h('a.btn', { href: `#practice-${themes[0].key}` }, `Extra practice: ${themes[0].name}`) : null,
          h('button.btn.quiet', { type: 'button', onclick: () => { results.fill(null); mountPlayer(); go(0); } }, 'Do it again'),
        ),
        themes.length > 1 ? h('p.more-practice', 'More practice: ', themes.slice(1).map((t, i) => [i ? ', ' : '', h('a', { href: `#practice-${t.key}` }, t.name)])) : null,
      ),
    );
    say('Lesson complete');
    window.scrollTo(0, 0);
  }

  if (at === 0) intro(); else go(at);
  return () => { active?.destroy?.(); };
}

/** "1. Nd6+ Ke6 2. Nxe4" for a move step's line. */
function numbered(step) {
  let n = 1, white = new Chess(step.fen).turn() === 'w', out = '';
  step.line.forEach((el, i) => {
    const san = Array.isArray(el) ? el[0] : el;
    if (white) out += `${n}. ${san} `;
    else { out += i === 0 ? `${n}... ${san} ` : `${san} `; n++; }
    white = !white;
  });
  return out.trim();
}

// ------------------------------------------------------------------ step types
function setStatic(board, step, fallbackOrientation = 'w') {
  const chess = new Chess(step.fen);
  board.setOrientation(step.orientation || fallbackOrientation);
  showPosition(board, chess, { animate: false });
  board.setArrows(step.arrows);
  board.setMarks(step.marks);
  return chess;
}

function feedbackBox() {
  const el = h('div.feedback', { role: 'status', hidden: true });
  return {
    el,
    show(kind, html) {
      el.hidden = false; el.className = `feedback ${kind}`; el.innerHTML = html;
      // On a phone the feedback can land below the fold: bring it into view above the button bar.
      requestAnimationFrame(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    },
    hide() { el.hidden = true; },
  };
}

const STEP = {
  show({ step, board, body, actions, nextBtn }) {
    setStatic(board, step);
    body.append(h('div.prose', { html: rich(step.text) }));
    actions.append(nextBtn);
    return {};
  },

  watch({ step, board, body, actions, nextBtn, done }) {
    const chess = setStatic(board, step);
    const start = step.fen;
    const moves = step.moves;
    let k = 0; // moves played so far
    const note = h('div.note', { hidden: true });
    const list = h('ol.movelist');
    const counter = new Chess(start);
    let n = +start.split(' ')[5] || 1;
    moves.forEach((san, i) => {
      const white = counter.turn() === 'w';
      const label = white ? `${n}.` : i === 0 ? `${n}…` : '';
      if (!white) n++;
      counter.move(san);
      list.append(h('li', { 'data-i': i }, label ? h('span.num', label) : null, san));
    });
    const back = h('button.btn.quiet', { type: 'button', disabled: true, onclick: () => jump(k - 1) }, 'Back');
    const play = h('button.btn.primary', { type: 'button', onclick: () => jump(k + 1) }, 'Play first move');
    body.append(h('div.prose', { html: rich(step.text) }), list, note);
    actions.append(back, play);

    function jump(to) {
      to = Math.max(0, Math.min(moves.length, to));
      chess.load(start);
      let last = null;
      for (let i = 0; i < to; i++) last = chess.move(moves[i]);
      k = to;
      if (k > 0) board.clearAnnotations(); else { board.setArrows(step.arrows); board.setMarks(step.marks); }
      showPosition(board, chess, { lastMove: last });
      [...list.children].forEach((li, i) => li.classList.toggle('on', i === k - 1));
      list.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const text = k > 0 ? step.notes?.[String(k - 1)] : null;
      note.hidden = !text;
      if (text) note.innerHTML = rich(text);
      back.disabled = k === 0;
      if (k >= moves.length) {
        if (play.isConnected) play.replaceWith(nextBtn);
        done(true);
      } else {
        if (nextBtn.isConnected) nextBtn.replaceWith(play);
        play.textContent = k === 0 ? 'Play first move' : 'Next move';
      }
    }
    return {};
  },

  move({ step, board, body, actions, nextBtn, done }) {
    const fb = feedbackBox();
    if (step.text) body.append(h('div.prose', { html: rich(step.text) }));
    body.append(h('p.task', step.prompt), fb.el);
    const hintBtn = h('button.btn.quiet', { type: 'button' }, 'Hint');
    const showBtn = h('button.btn.quiet', { type: 'button', hidden: true }, 'Show answer');
    actions.append(hintBtn, showBtn, nextBtn);
    const ex = new Exercise(board, { ...step }, {
      onCorrect(finished) { if (!finished) fb.show('good', '<p>Yes. Keep going.</p>'); },
      onAlsoGood(san) { fb.show('info', `<p><strong>${san}</strong> is a good move too, but there is something even clearer. Look again.</p>`); },
      onWrong(san, message) {
        showBtn.hidden = false;
        const extra = ex.mistakes >= 2 && step.hint ? `<p class="hint-text">Hint: ${rich(step.hint).replace(/^<p>|<\/p>$/g, '')}</p>` : '';
        fb.show('bad', (message ? rich(message) : `<p><strong>${san}</strong> is not it. Take it back and look again.</p>`) + extra);
        say('Not the right move');
      },
      onSolved() {
        hintBtn.hidden = true; showBtn.hidden = true;
        const verdict = ex.revealed ? 'Here is the answer.' : ex.clean ? 'Correct.' : ex.mistakes === 0 ? 'Correct, with a hint.' : 'Got there.';
        const played = ex.revealed ? `<p class="answer-line">${escapeHtml(numbered(step))}</p>` : '';
        fb.show('good', `<p class="verdict">${verdict}</p>${played}${rich(step.explain)}`);
        say('Solved');
        done(ex.clean);
      },
    });
    board.setArrows(step.arrows);
    board.setMarks(step.marks);
    ex.start().then(() => { if (!ex.dead) { board.setArrows(step.arrows); board.setMarks(step.marks); } });
    hintBtn.onclick = () => {
      const level = ex.hint();
      if (!level) return;
      showBtn.hidden = false;
      fb.show('info', `<p class="hint-text">Hint: ${rich(step.hint).replace(/^<p>|<\/p>$/g, '')}</p>`);
      if (level >= 2) hintBtn.hidden = true;
    };
    showBtn.onclick = () => {
      hintBtn.hidden = true; showBtn.hidden = true;
      fb.show('info', '<p>Watch the board. Each move is shown with an arrow before it is played.</p>');
      ex.reveal();
    };
    return { destroy: () => ex.destroy() };
  },

  choice({ step, board, body, actions, nextBtn, done }) {
    const chess = setStatic(board, step);
    let mistakes = 0, solved = false;
    if (step.text) body.append(h('div.prose', { html: rich(step.text) }));
    const list = h('div.options', { role: 'group', 'aria-label': 'Answers' });
    body.append(h('p.task', step.question), list);
    step.options.forEach((o) => {
      const why = h('span.why', { hidden: true }, o.why);
      const btn = h('button.option', { type: 'button' }, h('span.option-text', o.text), why);
      btn.onclick = () => {
        if (solved || btn.classList.contains('wrong')) return;
        why.hidden = false;
        if (o.move) {
          try { const mv = new Chess(chess.fen()).move(o.move); board.setArrows([`${mv.from}${mv.to}:${o.correct ? 'green' : 'red'}`]); } catch { /* not a move */ }
        }
        if (o.correct) {
          solved = true;
          btn.classList.add('right');
          for (const b of list.children) if (b !== btn) b.disabled = true;
          say('Correct');
          done(mistakes === 0);
        } else {
          mistakes++;
          btn.classList.add('wrong');
          btn.setAttribute('aria-disabled', 'true');
          say('Not that one');
        }
      };
      list.append(btn);
    });
    actions.append(nextBtn);
    return {};
  },

  squares({ step, board, body, actions, nextBtn, done }) {
    setStatic(board, step, 'w');
    const fb = feedbackBox();
    const targets = new Set(step.targets);
    const found = new Set();
    let mistakes = 0, helped = false, over = false;
    const count = h('p.found');
    const showBtn = h('button.btn.quiet', { type: 'button', hidden: true }, 'Show answer');
    if (step.text) body.append(h('div.prose', { html: rich(step.text) }));
    body.append(h('p.task', step.prompt), count, fb.el);
    actions.append(showBtn, nextBtn);
    const draw = () => {
      board.setMarks([...(step.marks || []), ...[...found].map((s) => `${s}:green`)]);
      count.textContent = targets.size > 1 ? `${found.size} of ${targets.size} found` : '';
    };
    const end = () => {
      over = true;
      board.setSelectMode(false);
      showBtn.hidden = true;
      fb.show('good', `<p class="verdict">${helped ? 'Here they are.' : mistakes ? 'Got there.' : 'Correct.'}</p>${rich(step.explain)}`);
      done(mistakes === 0 && !helped);
    };
    board.setSelectMode(true);
    board.onSquare = (sq) => {
      if (over || found.has(sq)) return;
      if (targets.has(sq)) {
        found.add(sq); draw(); board.flash(sq, 'good');
        if (found.size === targets.size) end(); else fb.hide();
      } else {
        mistakes++;
        board.flash(sq, 'bad');
        fb.show('bad', `<p><strong>${sq}</strong> is not one. Look again.</p>`);
        if (mistakes >= 2) showBtn.hidden = false;
      }
    };
    showBtn.onclick = () => { helped = true; for (const t of targets) found.add(t); draw(); end(); };
    draw();
    return { destroy: () => { board.setSelectMode(false); board.onSquare = null; } };
  },
};
