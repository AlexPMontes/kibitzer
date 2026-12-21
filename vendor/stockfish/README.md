# Stockfish (vendored)

These files are **Stockfish.js 19**, the lite single-threaded build: Stockfish 19 compiled to
WebAssembly with a small neural network. Kibitzer runs it as a child process speaking UCI over
stdin/stdout.

| File | SHA-256 |
|---|---|
| `stockfish-19-lite-single.js` | `2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c` |
| `stockfish-19-lite-single.wasm` | `ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de` |

- Taken unmodified from the npm package [`stockfish@19.0.2`](https://www.npmjs.com/package/stockfish/v/19.0.2)
  (`bin/` directory).
- Source code of this exact version: <https://github.com/nmrugg/stockfish.js/tree/v19.0.2>
  (build scripts and the Emscripten port), based on Stockfish 19:
  <https://github.com/official-stockfish/Stockfish/tree/sf_19>.
- Neural network: `nn-61e7af4bb97d` by Chris Bao (sscg13),
  <https://tests.stockfishchess.org/nns?network_name=nn-61e7af4bb97d>.
- Copyright: Stockfish.js (c) 2026 Chess.com, LLC; Stockfish (c) T. Romstad, M. Costalba,
  J. Kiiski, G. Linscott and other contributors.
- License: GNU General Public License v3, see [`Copying.txt`](Copying.txt).

`package.json` in this directory only marks the files as CommonJS, because the rest of Kibitzer
uses ES modules.

To update: download the new `stockfish` package from npm, copy the same two files from `bin/`,
and update the version, links and checksums above.
