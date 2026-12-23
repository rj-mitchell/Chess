# Knight School

Interactive chess lessons for improving players who already know the rules. Written for a
keen 11-year-old rated about 1000 to 1400.

The course is the point of the app: each lesson explains one idea on the board and then gets
you to use it. A bank of puzzles from real games is there as extra practice. There are no full
games against a computer.

## What is in it

- **30 lessons** in four sets: Tactics, Endgames, Strategy and Openings. A lesson opens with what
  it is about, then works through three to five named parts. Each part first teaches its idea
  (an explained diagram, or an example played through move by move) and then asks for it:
  find the move, pick the answer, tap the right squares. "Show answer" plays the solution
  slowly with arrows. The lesson ends with the points to remember.
- **About 10,000 practice puzzles** in 42 themes (forks, pins, back-rank mates, rook endings,
  opening traps by opening, and more), taken from the Lichess puzzle database. Puzzles are
  matched to the player's puzzle rating, which moves up and down as they solve.
- **Review pile**: a missed puzzle comes back after 1 day, then 3, 7 and 14 days, until it is learned.
- **Today's puzzle**: one easier puzzle a day on the Puzzles page.
- **Progress**: lessons finished, puzzle rating, days-in-a-row streak and results by theme,
  weakest first. Progress is stored in the browser on that device only.

## Run it

It is a static site with no build step.

```bash
npm install        # only needed for the tools and tests
npm run serve      # http://localhost:8080
```

Or serve the folder with any static web server. To put it online with GitHub Pages, set
Pages to deploy this branch from the repository root.

## How it is put together

| Path | What it is |
| --- | --- |
| `index.html`, `css/app.css` | The page and its styles (light and dark themes) |
| `js/app.js` | Routes the address hash to a screen (`#home`, `#track-tactics`, `#lesson-forks`, `#practice`, `#practice-fork`, `#review`, `#progress`) |
| `js/board.js` | The chessboard: drawing, animation, tap and drag input, arrows, promotion chooser |
| `js/exercise.js` | One find-the-move exercise: checks moves, plays replies, hints, shows the answer |
| `js/lesson.js` | Lesson player: opening page, parts, the five step types, summary |
| `js/puzzle.js` | Puzzle trainer, review session, today's puzzle |
| `js/store.js` | Saved progress, rating and review schedule |
| `js/views.js` | Home (the course), lesson lists, puzzle menu, progress page |
| `js/vendor/chess.js` | [chess.js](https://github.com/jhlywa/chess.js) for the rules of chess |
| `data/lessons/*.json` | The lessons. `data/lessons/README.md` explains the format |
| `data/curriculum.json` | Tracks and lesson order |
| `data/puzzles/*.json` | The practice bank, one file per theme |

## Checking the chess

Every lesson is machine-checked, because a chess lesson with a wrong answer is worse than none.

```bash
npm run validate              # every lesson, with Stockfish (slow the first time, then cached)
node tools/validate.mjs pins  # one lesson
node tools/validate.mjs pins --dump   # print each step with its board, for proof-reading
npm test                      # unit tests and data checks
node tools/e2e.mjs            # browser test: plays a lesson and puzzles (needs Playwright)
```

The validator checks that every position and move is legal, that the answer to each exercise is
the engine's best move with nothing else about as good, that the opponent defends sensibly, and
that stated facts ("this is a draw", "nothing defends c8") are true. Positions with seven pieces
or fewer are checked against the Lichess endgame tablebase. It also checks the shape of a lesson:
an introduction, named parts, and a teaching step at the start of each part.

The engine cannot check prose, so each lesson was also read sentence by sentence against its
boards (`--dump`), by someone other than its author.

After adding or changing lessons run `npm run index` to rebuild `data/lessons/index.json`.

To rebuild the puzzle bank, download and decompress `lichess_db_puzzle.csv.zst` from
<https://database.lichess.org/#puzzles> and run `node tools/build-puzzles.mjs path/to/lichess_db_puzzle.csv`.

## Credits

See `assets/CREDITS.md`. Chess pieces by Colin M.L. Burnett (CC BY-SA 3.0), rules by chess.js
(BSD), puzzles from the Lichess puzzle database (CC0). Stockfish is used only as a development
tool to check lessons and is not part of the app.
