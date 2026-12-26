# Credits

- **Chess pieces**: drawn by Colin M.L. Burnett ("Cburnett") and Rfc1394, from
  [Wikimedia Commons](https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces/Standard),
  licensed [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). The sprite in
  `js/pieces.js` is adapted from [cm-chessboard](https://github.com/shaack/cm-chessboard) by Stefan Haack.
- **Chess rules**: [chess.js](https://github.com/jhlywa/chess.js) by Jeff Hlywa, BSD 2-Clause
  (`js/vendor/chess.js`).
- **Practice puzzles**: the [Lichess puzzle database](https://database.lichess.org/#puzzles),
  released into the public domain (CC0). Every puzzle comes from a real game.
- **Chess engine**: [Stockfish](https://stockfishchess.org/) 19, in the small single-threaded WebAssembly build
  from [Stockfish.js](https://github.com/nmrugg/stockfish.js) by Nathan Rugg and Chess.com
  (`js/vendor/stockfish/`). Licensed under the GNU General Public License version 3; the licence text is in
  `js/vendor/stockfish/COPYING.txt` and the source code is at the links above. The app runs it as a separate
  background program and talks to it in the standard UCI text protocol. It is used unmodified.
- **Opening names**: the [Lichess openings list](https://github.com/lichess-org/chess-openings), released
  under CC0. `data/openings.json` is built from it by `tools/build-openings.mjs`, with British spelling.
