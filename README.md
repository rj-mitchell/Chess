# Knight School

Interactive chess lessons for improving players who already know the rules. Written for a
keen 11-year-old rated about 1000 to 1400.

The course is the point of the app: each lesson explains one idea on the board and then gets
you to use it. A bank of puzzles from real games is there as extra practice, and so is a coach
to play full games against, built for learning rather than for winning.

## What is in it

- **30 lessons** in four sets: Tactics, Endgames, Strategy and Openings. A lesson opens with what
  it is about, then works through three to five named parts. Each part first teaches its idea
  (an explained diagram, or an example played through move by move) and then asks for it:
  find the move, pick the answer, tap the right squares. "Show answer" plays the solution
  slowly with arrows. The lesson ends with the points to remember.
- **About 10,000 practice puzzles** in 42 themes (forks, pins, back-rank mates, rook endings,
  opening traps by opening, and more), taken from the Lichess puzzle database. Puzzles are
  matched to the player's puzzle rating, which moves up and down as they solve.
- **Play the coach**: a full game against the Stockfish engine, set up as a teacher.
  - It checks every move you make. If one loses material, allows a checkmate or misses a win, it
    stops before replying, says what is wrong, and offers to let you take it back. "Show me why"
    plays the punishing line on the board, and "Show a better move" plays what you could have done.
  - It also stops for an ordinary move that passes up an obvious better one: a checkmate in one or
    two, or a piece that could simply be taken, even when you are winning anyway.
  - Quiet mistakes are explained too. When a move loses nothing but makes the position worse,
    the coach looks on the board for the reason (a blocked pawn, a king that can no longer
    castle, a knight on the edge, a piece left loose, time wasted in the opening) and says what
    the better move does instead, with a pointer to the lesson on it. A clear one stops the
    game; a small one gets a remark and a `?!` in the move list, and the game goes on.
  - A protected piece that is lost all the same is explained by counting: "I have three pieces
    attacking d5: my pawn, knight and bishop. You have only two protecting it." Pieces lined up
    behind one another count. "Show me why" then plays the taking back out until the defenders
    run out. A piece taken by something worth less gets that reason.
  - A swap is never called a loss. Taking a queen and being taken back is an exchange, and the
    coach counts what your own capture took before it says a move loses anything.
  - After the game (or when you give one up half way) the coach gives a rundown: up to three
    things you did well and three to work on, each with its lesson. It is counted from the
    game itself: centre pawns in the opening, which pieces were still at home on move 12, when
    you castled, pieces left to be taken, chances taken, rooks on open files, swaps when ahead
    or behind, and what the king did in the endgame.
  - When the better move is not obvious, "Show a better move" asks the engine for the idea
    behind it. A sacrifice is played out until it pays off, or until the coach can say what it
    buys ("my king has been dragged out to e6"). A quiet move is checked for a threat behind it.
  - A bar beside the board shows who is ahead, with a few words under it. Below that is the
    material count (the extra pieces each side has, and the balance in points) and the name of
    the opening, which the coach also says out loud the first time it comes up.
  - Explanations stay short and concrete. A move is only said to "lose" something when it is
    lost within three moves, and the line shown stops once the point is made. Each move of the
    line is put into words as it is played ("I take your bishop on a6 with my pawn").
  - It is strong but beatable: it plays good moves, then slips on purpose now and then, more
    often on the gentler levels and more often when it is well ahead. When it has slipped it
    says so ("I've just made a mistake. Can you see how to punish it?"). Hints go from what
    there is to win, to the piece, to the move.
  - Three strengths: Gentle, Steady and Tough. The game is saved as it goes.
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
| `js/app.js` | Routes the address hash to a screen (`#home`, `#track-tactics`, `#lesson-forks`, `#practice`, `#practice-fork`, `#review`, `#play`, `#progress`) |
| `js/board.js` | The chessboard: drawing, animation, tap and drag input, arrows, promotion chooser |
| `js/exercise.js` | One find-the-move exercise: checks moves, plays replies, hints, shows the answer |
| `js/lesson.js` | Lesson player: opening page, parts, the five step types, summary |
| `js/puzzle.js` | Puzzle trainer, review session, today's puzzle |
| `js/play.js` | Play the coach: set-up, the game screen, warnings, take-backs, hints |
| `js/coach.js` | The coach's judgement: grading a move, what a line wins, which move it plays, when it slips |
| `js/explain.js` | The coach's reasons in words: what a quiet move does for a position, and the idea behind a sacrifice |
| `js/review.js` | The rundown after a game: what went well and what to work on, counted from the moves and the warnings |
| `js/engine.js` | Runs Stockfish in a background worker and talks to it |
| `js/vendor/stockfish/` | [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19, small single-threaded build (GPLv3) |
| `js/store.js` | Saved progress, rating, review schedule and the game in progress |
| `js/views.js` | Home (the course), lesson lists, puzzle menu, progress page |
| `js/vendor/chess.js` | [chess.js](https://github.com/jhlywa/chess.js) for the rules of chess |
| `data/lessons/*.json` | The lessons. `data/lessons/README.md` explains the format |
| `data/curriculum.json` | Tracks and lesson order |
| `data/puzzles/*.json` | The practice bank, one file per theme |
| `data/openings.json` | Opening names by position, for the coach |

## Checking the chess

Every lesson is machine-checked, because a chess lesson with a wrong answer is worse than none.

```bash
npm run validate              # every lesson, with Stockfish (slow the first time, then cached)
node tools/validate.mjs pins  # one lesson
node tools/validate.mjs pins --dump   # print each step with its board, for proof-reading
npm test                      # unit tests and data checks, including the coach's judgement
node tools/e2e.mjs            # browser test: plays a lesson, puzzles and a game (needs Playwright)
npm run spar -- --level=steady --coached   # how strong is the coach? plays it against a 1320-rated engine
```

The validator checks that every position and move is legal, that the answer to each exercise is
the engine's best move with nothing else about as good, that the opponent defends sensibly, and
that stated facts ("this is a draw", "nothing defends c8") are true. Positions with seven pieces
or fewer are checked against the Lichess endgame tablebase. It also checks the shape of a lesson:
an introduction, named parts, and a teaching step at the start of each part.

The engine cannot check prose, so each lesson was also read sentence by sentence against its
boards (`--dump`), by someone other than its author.

After adding or changing lessons run `npm run index` to rebuild `data/lessons/index.json`.

To rebuild the opening names, download `a.tsv` to `e.tsv` from
<https://github.com/lichess-org/chess-openings> into a folder and run
`node tools/build-openings.mjs path/to/folder`.

To rebuild the puzzle bank, download and decompress `lichess_db_puzzle.csv.zst` from
<https://database.lichess.org/#puzzles> and run `node tools/build-puzzles.mjs path/to/lichess_db_puzzle.csv`.

## Credits

See `assets/CREDITS.md`. Chess pieces by Colin M.L. Burnett (CC BY-SA 3.0), rules by chess.js
(BSD), puzzles from the Lichess puzzle database (CC0), opening names from the Lichess openings list (CC0). The coach and the lesson checker use
Stockfish (GPLv3); the small build in `js/vendor/stockfish/` ships with the app, unmodified.
