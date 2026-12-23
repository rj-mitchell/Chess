// Menu screens: home, a track's lesson list, the practice menu and the progress page.
import { store, START_RATING } from './store.js';
import { mountWarmup } from './puzzle.js';
import { pieceSvg } from './board.js';
import { h, append, loadJson, plural } from './util.js';

const TRACK_PIECE = { tactics: 'wn', endgames: 'wk', strategy: 'wb', openings: 'wp' };

function masthead(current) {
  const due = store.dueReviews().length;
  const link = (hash, label, extra) => h('a', { href: `#${hash}`, 'aria-current': current === hash ? 'page' : null }, label, extra);
  return h('header.masthead',
    h('a.wordmark', { href: '#home' }, h('span.mark', { html: pieceSvg('wn'), 'aria-hidden': 'true' }), h('span', 'Knight School')),
    h('nav', { 'aria-label': 'Main' },
      link('home', 'Lessons'),
      link('practice', 'Practice'),
      link('review', 'Review', due ? h('span.badge', { 'aria-label': `${due} due` }, String(due)) : null),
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

  const warm = h('section.warmup', { 'aria-label': 'Warm-up puzzle' }, h('p.boot', 'Setting up the board…'));
  append(root, 
    masthead('home'),
    h('section.stats', { 'aria-label': 'Your progress' },
      h('div.stat', h('span.stat-num', String(streak)), h('span.stat-label', streak === 1 ? 'day in a row' : 'days in a row')),
      h('div.stat', h('span.stat-num', String(store.state.rating)), h('span.stat-label', 'puzzle rating')),
      h('div.stat', h('span.stat-num', `${doneLessons}/${totalLessons}`), h('span.stat-label', 'lessons done'))),
    warm,
    up ? h('a.nextup', { href: `#lesson-${up.id}`, class: `nextup track-${up.track.key}` },
      h('span.eyebrow', up.resume ? 'Carry on where you stopped' : doneLessons ? 'Next lesson' : 'Start here'),
      h('span.nextup-title', up.title),
      h('span.nextup-blurb', up.blurb),
      h('span.btn.primary', { 'aria-hidden': 'true' }, up.resume ? 'Resume' : 'Start lesson')) : null,
    h('section.tracks', { 'aria-label': 'Lessons' },
      h('h2.section-title', 'Lessons'),
      h('div.track-grid', tracks.map((t) => {
        const p = trackProgress(t);
        return h(`a.track-card.track-${t.key}`, { href: `#track-${t.key}` },
          h('span.track-piece', { html: pieceSvg(TRACK_PIECE[t.key] || 'wp'), 'aria-hidden': 'true' }),
          h('span.track-name', t.name),
          h('span.track-blurb', t.blurb),
          h('span.track-foot', meter(p.done, p.total), h('span.track-count', `${p.done} of ${p.total}`)));
      }))),
    h('section.extras',
      h('a.extra', { href: '#practice' }, h('span.extra-title', 'Practice puzzles'), h('span.extra-blurb', 'Thousands of positions from real games, sorted by theme and matched to your rating.')),
      h('a.extra', { href: '#review' }, h('span.extra-title', due ? `Review: ${plural(due, 'puzzle')} due` : 'Review'), h('span.extra-blurb', due ? 'Puzzles you missed are back for another go.' : 'Puzzles you miss come back here a day later.'))),
    footer(),
  );
  let cleanup = null;
  mountWarmup(warm).then((fn) => { cleanup = fn; }).catch(() => { warm.hidden = true; });
  return () => cleanup?.();
}

function footer() {
  return h('footer.foot',
    h('p', 'Puzzles come from the ', h('a', { href: 'https://database.lichess.org/#puzzles', target: '_blank', rel: 'noopener' }, 'Lichess puzzle database'), ' (public domain). Chess pieces by Colin M.L. Burnett, CC BY-SA 3.0. Your progress is saved in this browser only.'));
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
      h('h1', 'Practice'),
      h('p.lede', `Every puzzle is from a real game. They get harder as your rating goes up. Your rating is ${store.state.rating}.`)),
    tile(index.mixed, '.featured'),
    index.groups.map((g) => h('section.theme-group',
      h('h2.section-title', g.name),
      h('div.theme-grid', index.themes.filter((t) => t.group === g.key).map((t) => tile(t))))),
    footer(),
  );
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
      h('div.stat', h('span.stat-num', String(store.streak())), h('span.stat-label', 'days in a row')),
      h('div.stat', h('span.stat-num', String(s.rating)), h('span.stat-label', s.played ? `puzzle rating (started at ${START_RATING})` : 'puzzle rating')),
      h('div.stat', h('span.stat-num', String(solved)), h('span.stat-label', `puzzles solved of ${tried} tried`))),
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
