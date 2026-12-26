// Menu screens: home, a track's lesson list, the practice menu and the progress page.
import { store, START_RATING } from './store.js';
import { mountWarmup } from './puzzle.js';
import { pieceSvg } from './board.js';
import { h, append, loadJson, plural } from './util.js';

const TRACK_PIECE = { tactics: 'wn', endgames: 'wk', strategy: 'wb', openings: 'wp' };

export function masthead(current) {
  const due = store.dueReviews().length;
  const link = (hash, label, extra) => h('a', { href: `#${hash}`, 'aria-current': current === hash ? 'page' : null }, label, extra);
  return h('header.masthead',
    h('a.wordmark', { href: '#home' }, h('span.mark', { html: pieceSvg('wn'), 'aria-hidden': 'true' }), h('span', 'Knight School')),
    h('nav', { 'aria-label': 'Main' },
      link('home', 'Lessons'),
      link('practice', 'Puzzles', due ? h('span.badge', { 'aria-label': `${due} to review` }, String(due)) : null),
      link('play', 'Play'),
      link('progress', 'Progress')));
}

function trackProgress(track) {
  const done = track.lessons.filter((l) => store.lesson(l.id).done).length;
  return { done, total: track.lessons.length };
}

function meter(done, total) {
  return h('span.meter', { role: 'img', 'aria-label': `${done} of ${total} done` },
    h('span.meter-fill', { style: { width: `${total ? (done / total) * 100 : 0}%` } }));
}

/** The lesson to suggest next: one already started, otherwise the first unfinished one. */
function nextUp(tracks) {
  const all = tracks.flatMap((t) => t.lessons.map((l) => ({ ...l, track: t })));
  const started = all.find((l) => !store.lesson(l.id).done && store.lesson(l.id).at > 0);
  if (started) return { ...started, resume: true };
  // carry on in the track with the most recent progress, else the first track
  const byProgress = tracks.slice().sort((a, b) => trackProgress(b).done - trackProgress(a).done);
  for (const t of byProgress) {
    const p = trackProgress(t);
    if (p.done > 0 && p.done < p.total) { const l = t.lessons.find((x) => !store.lesson(x.id).done); return { ...l, track: t }; }
  }
  return all.find((l) => !store.lesson(l.id).done) || null;
}

export async function homeView(root) {
  const { tracks } = await loadJson('data/lessons/index.json');
  root.innerHTML = '';
  root.className = 'view home';
  const totalLessons = tracks.reduce((n, t) => n + t.lessons.length, 0);
  const doneLessons = tracks.reduce((n, t) => n + trackProgress(t).done, 0);
  const streak = store.streak();
  const due = store.dueReviews().length;
  const up = nextUp(tracks);

  append(root,
    masthead('home'),
    up ? h(`a.hero.track-${up.track.key}`, { href: `#lesson-${up.id}` },
      h('span.eyebrow', up.resume ? 'Carry on where you stopped' : doneLessons ? 'Your next lesson' : 'Start here'),
      h('span.hero-title', up.title),
      h('span.hero-blurb', up.blurb),
      h('span.hero-where', `${up.track.name} · Lesson ${up.track.lessons.findIndex((l) => l.id === up.id) + 1} of ${up.track.lessons.length} · about ${up.minutes} minutes`),
      h('span.btn.primary', { 'aria-hidden': 'true' }, up.resume ? 'Carry on' : 'Start lesson'))
      : h('section.hero.all-done',
        h('span.eyebrow', 'Course complete'),
        h('span.hero-title', 'Every lesson done'),
        h('span.hero-blurb', 'Go back over any lesson you like, or keep sharp with the puzzles.')),
    h('section.stats.two', { 'aria-label': 'Your progress' },
      h('div.stat', h('span.stat-num', `${doneLessons}/${totalLessons}`), h('span.stat-label', 'lessons done')),
      h('div.stat', h('span.stat-num', String(streak)), h('span.stat-label', streak === 1 ? 'day in a row' : 'days in a row'))),
    h('section.tracks', { 'aria-label': 'The course' },
      h('h2.section-title', 'The course'),
      h('p.section-lede', `${totalLessons} lessons in four sets. Each lesson explains one idea on the board, then gets you to use it. Start with Tactics and take each set in order.`),
      h('div.track-grid', tracks.map((t) => {
        const p = trackProgress(t);
        const next = t.lessons.find((l) => !store.lesson(l.id).done);
        return h(`a.track-card.track-${t.key}`, { href: `#track-${t.key}` },
          h('span.track-piece', { html: pieceSvg(TRACK_PIECE[t.key] || 'wp'), 'aria-hidden': 'true' }),
          h('span.track-name', t.name),
          h('span.track-blurb', t.blurb),
          h('span.track-next', next ? `${p.done ? 'Next' : 'First'}: ${next.title}` : 'All done'),
          h('span.track-foot', meter(p.done, p.total), h('span.track-count', `${p.done} of ${p.total}`)));
      }))),
    h('section.extras', { 'aria-label': 'Extra practice' },
      h('h2.section-title', 'Extra practice'),
      h('p.section-lede', 'Finished a lesson? Puzzles from real games help the idea stick, and a game against the coach lets you try it out.'),
      h('div.extras-grid',
        h('a.extra', { href: '#play' }, h('span.extra-title', store.game ? 'Carry on your game' : 'Play the coach'), h('span.extra-blurb', 'A full game. The coach warns you when you slip and lets you take the move back.')),
        h('a.extra', { href: '#practice' }, h('span.extra-title', 'Puzzles'), h('span.extra-blurb', "Today's puzzle, and thousands more sorted by idea.")),
        h('a.extra', { href: '#review' }, h('span.extra-title', due ? `Review: ${plural(due, 'puzzle')} due` : 'Review'), h('span.extra-blurb', due ? 'Puzzles you missed are back for another go.' : 'Puzzles you miss come back here a day later.')))),
    footer(),
  );
}

function footer() {
  return h('footer.foot',
    h('p', 'Puzzles come from the ', h('a', { href: 'https://database.lichess.org/#puzzles', target: '_blank', rel: 'noopener' }, 'Lichess puzzle database'), ' (public domain). Chess pieces by Colin M.L. Burnett, CC BY-SA 3.0. The coach uses the Stockfish engine (GPL). Your progress is saved in this browser only.'));
}

export async function trackView(root, key) {
  const { tracks } = await loadJson('data/lessons/index.json');
  const track = tracks.find((t) => t.key === key);
  if (!track) throw new Error('No such set of lessons.');
  const p = trackProgress(track);
  root.innerHTML = '';
  root.className = `view track track-${key}`;
  append(root, 
    masthead('home'),
    h('header.page-head',
      h('a.back', { href: '#home' }, h('span.back-arrow', { 'aria-hidden': 'true' }, '←'), 'All lessons'),
      h('h1', track.name),
      h('p.lede', track.blurb),
      h('p.page-progress', meter(p.done, p.total), h('span', `${p.done} of ${p.total} lessons done`))),
    h('ol.lesson-list', track.lessons.map((l, i) => {
      const s = store.lesson(l.id);
      const state = s.done ? `Done · ${s.best}%` : s.at > 0 ? 'Started' : `${l.minutes} min`;
      return h('li', h(`a.lesson-row${s.done ? '.done' : ''}`, { href: `#lesson-${l.id}` },
        h('span.lesson-num', { 'aria-hidden': 'true' }, String(i + 1).padStart(2, '0')),
        h('span.lesson-main', h('span.lesson-title', l.title), h('span.lesson-blurb', l.blurb)),
        h(`span.lesson-state${s.done ? '.done' : ''}`, state)));
    })),
    footer(),
  );
}

export async function practiceMenuView(root) {
  const index = await loadJson('data/puzzles/index.json');
  const due = store.dueReviews().length;
  const warm = h('section.warmup', { 'aria-label': "Today's puzzle" }, h('p.boot', 'Setting up the board…'));
  root.innerHTML = '';
  root.className = 'view practice-menu';
  const tile = (t, cls = '') => {
    const s = store.theme(t.key);
    return h(`a.theme-tile${cls}`, { href: `#practice-${t.key}` },
      h('span.theme-name', t.name),
      h('span.theme-blurb', t.blurb),
      h('span.theme-count', s.solved ? `${s.solved} solved` : `${t.count} puzzles`));
  };
  append(root, 
    masthead('practice'),
    h('header.page-head',
      h('h1', 'Puzzles'),
      h('p.lede', `Extra practice for after your lessons. Every puzzle is from a real game, and they get harder as your rating goes up. Your rating is ${store.state.rating}.`)),
    warm,
    h('a.extra', { href: '#review' }, h('span.extra-title', due ? `Review: ${plural(due, 'puzzle')} due` : 'Review'), h('span.extra-blurb', due ? 'Puzzles you missed are back for another go.' : 'Puzzles you miss come back here a day later.')),
    tile(index.mixed, '.featured'),
    index.groups.map((g) => h('section.theme-group',
      h('h2.section-title', g.name),
      h('div.theme-grid', index.themes.filter((t) => t.group === g.key).map((t) => tile(t))))),
    footer(),
  );
  let cleanup = null;
  mountWarmup(warm).then((fn) => { cleanup = fn; }).catch(() => { warm.hidden = true; });
  return () => cleanup?.();
}

export async function progressView(root) {
  const [{ tracks }, index] = await Promise.all([loadJson('data/lessons/index.json'), loadJson('data/puzzles/index.json')]);
  root.innerHTML = '';
  root.className = 'view progress';
  const s = store.state;
  const names = new Map([...index.themes, index.mixed].map((t) => [t.key, t.name]));
  const themes = Object.entries(s.themes).filter(([k, v]) => v.tried >= 3 && names.has(k))
    .map(([k, v]) => ({ key: k, name: names.get(k), tried: v.tried, solved: v.solved, pct: Math.round((v.solved / v.tried) * 100) }))
    .sort((a, b) => a.pct - b.pct);
  const tried = Object.values(s.themes).reduce((n, v) => n + v.tried, 0);
  const solved = Object.values(s.themes).reduce((n, v) => n + v.solved, 0);
  const confirm = h('div.confirm', { hidden: true },
    h('p', 'This wipes your lessons, rating and review pile on this device. It cannot be undone.'),
    h('div.panel-actions',
      h('button.btn.danger', { type: 'button', onclick: () => { store.reset(); progressView(root); } }, 'Yes, start again'),
      h('button.btn.quiet', { type: 'button', onclick: () => { confirm.hidden = true; } }, 'Keep my progress')));
  append(root, 
    masthead('progress'),
    h('header.page-head', h('h1', 'Progress')),
    h('section.stats',
      h('div.stat', h('span.stat-num', `${tracks.reduce((n, t) => n + trackProgress(t).done, 0)}/${tracks.reduce((n, t) => n + t.lessons.length, 0)}`), h('span.stat-label', 'lessons done')),
      h('div.stat', h('span.stat-num', String(s.rating)), h('span.stat-label', s.played ? `puzzle rating (started at ${START_RATING})` : 'puzzle rating')),
      h('div.stat', h('span.stat-num', String(solved)), h('span.stat-label', `puzzles solved of ${tried} tried`))),
    h('p.streak-line', `${plural(store.streak(), 'day')} in a row.`,
      s.coach?.played ? ` Games against the coach: ${s.coach.played} played, ${s.coach.won} won, ${s.coach.drawn} drawn.` : ''),
    h('section',
      h('h2.section-title', 'Lessons'),
      h('div.track-rows', tracks.map((t) => {
        const p = trackProgress(t);
        return h(`a.track-row.track-${t.key}`, { href: `#track-${t.key}` }, h('span.track-name', t.name), meter(p.done, p.total), h('span.track-count', `${p.done} of ${p.total}`));
      }))),
    h('section',
      h('h2.section-title', 'Puzzle themes, weakest first'),
      themes.length
        ? h('table.theme-table',
          h('thead', h('tr', h('th', { scope: 'col' }, 'Theme'), h('th.num', { scope: 'col' }, 'Solved'), h('th.num', { scope: 'col' }, 'First time'))),
          h('tbody', themes.map((t) => h('tr',
            h('th', { scope: 'row' }, h('a', { href: `#practice-${t.key}` }, t.name)),
            h('td.num', `${t.solved} of ${t.tried}`),
            h('td.num', h(`span.pill.${t.pct >= 75 ? 'good' : t.pct >= 50 ? 'mid' : 'low'}`, `${t.pct}%`))))))
        : h('p.empty', 'Solve at least three puzzles in a theme and it will show up here, so you can see what to practise.')),
    h('section.reset',
      h('button.btn.quiet', { type: 'button', onclick: () => { confirm.hidden = false; confirm.querySelector('button').focus(); } }, 'Reset all progress'),
      confirm),
    footer(),
  );
}
