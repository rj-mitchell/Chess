# Writing lessons

Each lesson is one JSON file in this folder. `forks.json` is the model: read it first.
The order of lessons is set in `data/curriculum.json`.

## Who it is for

A keen 11-year-old who plays at about 1000 to 1400. They know every rule, read chess
notation, and have heard of forks and pins, but miss them in games.

- Short sentences. Plain words. Talk to the reader as "you".
- British spelling: centre, defence, colour, practise (verb), practice (noun).
- Explain a new chess word once, in **bold**, the first time it appears.
- These are lessons, not puzzle sets. **Teach first, then ask.** Nothing is tested before it has
  been shown or explained. Every exercise is there to practise the idea just taught.
- Friendly, never babyish. No jokes that need explaining. At most one exclamation mark per lesson.
- No em-dashes. No "simply", "obviously", "just".
- Every statement about the position must be true on the board. Check it with the tools below.

## File format

```jsonc
{
  "id": "forks",              // same as the file name
  "track": "tactics",         // tactics | endgames | strategy | openings
  "title": "Forks",           // 6 words at most
  "blurb": "Attack two things at once. Your opponent can only save one.",   // 18 words at most
  "intro": "A fork is one piece attacking two things at once. ...",          // 50 words at most
  "practice": ["fork"],       // puzzle themes to offer afterwards (keys from tools/themes.mjs); may be []
  "steps": [ ... ],           // 10 to 16 steps in 3 to 5 parts
  "takeaways": ["...", "..."] // 2 to 4 one-sentence points to remember
}
```

`intro` is shown on the lesson's opening screen: what the idea is and why it wins games, in two
or three short sentences.

### Parts

A lesson is split into 3 to 5 named **parts**, each one idea. The step that opens a part carries
`"part": "Setting up a fork"` (5 words at most). The reader sees the part names as headings.

- Every part opens with a teaching step (`show` or `watch`) that explains its idea on a board,
  with arrows, marks or a played-out example. Then come one to four exercises on that idea.
- A worked example is the best teaching step for tactics: a `watch` that plays through a real
  example move by move, with a note on each important move saying why it works. The exercises
  that follow ask the reader to do the same thing in a new position.
- Only the last part may be exercises alone, as a "Test yourself" round on the whole lesson.
- A part has 2 to 5 steps. At least 3 steps in the lesson are teaching steps, and at least half
  are exercises.
- Exercises (`move`, `choice`, `squares`) may carry a `title` and a short `text` above the task.
  Use the text to add one small point or to say what is new about this example. It must not
  give the answer away.

Tactics and endgame lessons need at least 3 `move` steps, openings 2, strategy 1.

### Fields every step can have

| Field | Meaning |
| --- | --- |
| `type` | `show`, `watch`, `move`, `choice` or `squares` |
| `part` | On the first step of each part: the part's name |
| `fen` | The position. Must be legal. |
| `title` | Optional heading, 8 words at most |
| `text` | Explanation. `**bold**`, `*italic*`, blank line for a new paragraph |
| `arrows` | `["e7g6", "e7d5:red"]` colours: green (default), red, blue, yellow |
| `marks` | `["f7", "c8:red"]` highlighted squares |
| `orientation` | `"white"` or `"black"`. Default: the side to move for `move` steps, otherwise white |
| `facts` | Machine-checked claims about the position (see below). Never shown to the reader |

### `show`: explain something

`text` (75 words at most) with arrows and marks. Use it to introduce an idea. Avoid two in a row:
if an idea needs more room, make the second one a `watch`.

### `watch`: step through moves

```json
{ "type": "watch", "fen": "...", "text": "Intro shown before the first move.",
  "moves": ["e4", "c5", "Nf3"],
  "notes": { "2": "Shown after the third move (index 2)." } }
```

Up to 16 moves; notes are 45 words at most. Moves here may be mistakes, as long as a note says so.

### `move`: find the move

```json
{ "type": "move", "fen": "...",
  "text": "Optional teaching point shown above the task (60 words at most).",
  "prompt": "White to move. Fork the king and the queen.",
  "line": ["Nd6+", "Ke6", "Nxe4"],
  "hint": "Find the knight check that also attacks e4.",
  "explain": "Shown once it is solved: why it worked.",
  "wrong": { "Ng7": "Shown if the reader plays this tempting first move." } }
```

- `line` starts with the reader's move and alternates with the opponent's replies. It must end
  on the reader's move. Use exact notation, including `+` and `#`.
- A reader's entry can be a list when two moves are equally right: `["Qxc8", ["Rd8#", "Qd8#"]]`.
  If it is not the last move, the rest of the line must still be playable after each of them.
- A move that delivers checkmate is always accepted, whatever the line says.
- `prompt` always says who is to move and what to aim for. It must not give the move away.
- `wrong` gives a specific reply for one or two tempting first moves. Explain what goes wrong.
- `alsoGood: ["Kd5"]` lists moves that are fine but are not the point. The reader is told
  "that works too, now find the lesson move" and no mistake is counted.
- `allowWeak: ["Kxf7"]` lists opponent replies in the line that are deliberately not the best defence.

The engine checks every `move` step: the answer must be the best move, no unlisted move may be
about as good, and the opponent must defend sensibly. **Choose positions where the answer is
clearly the only good move.** If the checker says another move is as good, find a better position
before reaching for `alsoGood`.

### `choice`: pick an answer

```json
{ "type": "choice", "fen": "...", "question": "Which king move keeps the rook safe?",
  "options": [
    { "text": "Kd7", "move": "Kd7", "correct": false, "why": "Shown when picked." },
    { "text": "Kf7", "move": "Kf7", "correct": true,  "why": "Shown when picked." } ] }
```

2 to 4 options, exactly one correct, each with a `why`. If the options are moves, give `move`
and the engine checks that the correct one is clearly better. For questions about an idea with
no move to compare ("Which pawn is isolated?"), leave `move` out. Only set `"concept": true` when
the options have moves but the question is not about which move is strongest.

### `squares`: tap the right squares

```json
{ "type": "squares", "fen": "...", "prompt": "Tap every black piece that nothing defends.",
  "targets": ["a5", "h8"], "explain": "Shown when all are found." }
```

Good for "spot it" skills: loose pieces, fork squares, weak pawns, outposts, key squares.
The prompt must make the full set of targets unambiguous. Back the targets with `facts`.

### `facts`: claims the checker verifies

Add a fact for every claim the text depends on. Each may take `"after": ["Nb4+"]` to play moves first.

```json
{ "eval": "white-winning" }      // also black-winning, white-better, black-better, equal, draw
{ "undefended": "c8" }           // a piece with no defender
{ "hanging": "c8" }              // undefended and attacked
{ "defended": "e5" }
{ "attackers": "f7", "by": "w", "count": 2 }
{ "pinned": "f6" }               // pinned to its own king
{ "mate": "Qxf7#" }
{ "legal": "O-O" }   { "illegal": "O-O" }
{ "piece": "N", "on": "f3" }     // uppercase White, lowercase Black
{ "isolated": "d5" }  { "doubled": "c3" }  { "passed": "a5" }
{ "openFile": "d" }   { "halfOpenFile": "c", "for": "w" }
{ "outpost": "d5", "for": "w" }  // no enemy pawn can ever attack it, and a friendly pawn guards it
```

Positions with 7 pieces or fewer are checked against the endgame tablebase, so "win" and "draw" are exact.

## Tools

```bash
node tools/pos.mjs "<fen>"                       # board, loose pieces, pins, legal moves, engine lines
node tools/pos.mjs "<fen>" --moves "Nd6+ Ke6"    # ...after these moves
node tools/pos.mjs "<fen>" --try "Ng7 Nf6"       # engine verdict on particular moves
node tools/pos.mjs --pgn "1.e4 e5 2.Nf3 Nc6"     # reach a position by moves from the start
node tools/find-puzzles.mjs --theme fork --max 1000 --plies 3 --n 10   # real-game examples (see file header)
node tools/validate.mjs forks                    # check a lesson (engine; slow the first time, then cached)
node tools/validate.mjs forks --no-engine        # quick structure and legality check
node tools/validate.mjs forks --dump             # print every step with its board, for proof-reading
```

`find-puzzles` needs `.cache/puzzles.csv`, which `tools/build-puzzles.mjs` creates from the Lichess
puzzle database. Real-game positions make the best tactics examples because they are already
engine-checked: use ones rated under about 1300, with few pieces where possible.

A lesson is finished when `node tools/validate.mjs <id>` reports 0 errors and you have read the
`--dump` output against each board and found every sentence true.
