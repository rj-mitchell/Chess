# Stockfish

The chess engine the coach uses: [Stockfish](https://stockfishchess.org/) 19, in the small
single-threaded WebAssembly build from [Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2
(Nathan Rugg, Chess.com). The two engine files are copied unchanged from the `stockfish` npm package.

Licence: GNU General Public License version 3 (see `COPYING.txt`). Source code:
<https://github.com/nmrugg/stockfish.js> and <https://github.com/official-stockfish/Stockfish>.

To update: `npm install stockfish@<version>`, copy `stockfish-<n>-lite-single.js` and `.wasm`
from `node_modules/stockfish/bin/` into this folder, and change the file name in `js/engine.js`.
