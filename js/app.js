// Knight School: routes the address-bar hash to a screen.
import { homeView, trackView, practiceMenuView, progressView } from './views.js';
import { lessonView } from './lesson.js';
import { practiceView, reviewView } from './puzzle.js';
import { playView } from './play.js';
import { ensureSprite } from './board.js';
import { h } from './util.js';

const main = document.getElementById('main');
let cleanup = null;
let token = 0;

function route(hash) {
  const name = hash.replace(/^#/, '') || 'home';
  if (name === 'home') return (root) => homeView(root);
  if (name === 'practice') return (root) => practiceMenuView(root);
  if (name === 'review') return (root) => reviewView(root);
  if (name === 'progress') return (root) => progressView(root);
  if (name === 'play') return (root) => playView(root);
  if (name.startsWith('track-')) return (root) => trackView(root, name.slice(6));
  if (name.startsWith('lesson-')) return (root) => lessonView(root, name.slice(7));
  if (name.startsWith('practice-')) return (root) => practiceView(root, name.slice(9));
  return null;
}

async function render() {
  const mine = ++token;
  const view = route(location.hash);
  if (!view) { location.replace('#home'); return; }
  try { cleanup?.(); } catch { /* a view that fails to tidy up must not block navigation */ }
  cleanup = null;
  window.scrollTo(0, 0);
  try {
    const result = await view(main);
    if (mine !== token) { result?.(); return; }
    cleanup = typeof result === 'function' ? result : null;
  } catch (err) {
    if (mine !== token) return;
    console.error(err);
    main.className = 'view oops';
    main.innerHTML = '';
    main.append(
      h('h1', 'That page did not load'),
      h('p', 'Check your connection and try again. Your progress is safe.'),
      h('p', h('a.btn.primary', { href: '#home' }, 'Back to the start')),
      h('p.meta', String(err.message || err)));
  }
}

ensureSprite();
addEventListener('hashchange', render);
render();
