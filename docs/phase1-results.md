# Phase 1 results

## Step 1: Stockfish spike (2026-12-21)

`npm run spike:stockfish -- <engine>` runs each engine as a child process speaking UCI, the way
the server will, over the 34 positions of the sample game, twice per setting on fresh processes.
Package: `stockfish` 19.0.2 on npm (GPL-3.0, Stockfish 19 compiled to WebAssembly by
nmrugg/Chess.com). Machine: Apple M4, Node 26, Threads=1, Hash=64 MB.

The package is 161 MB to download and 205 MB installed because it ships every build:

| Build | Files | Notes |
|---|---|---|
| full (multi- and single-threaded) | 99 MB `.wasm` each | full-size neural network |
| lite (multi- and single-threaded) | 1.7–1.9 MB | small network, "far stronger than any human" per its README |
| asm.js | 3 MB | slow and weak; last resort |

**Lite, single-threaded** (`stockfish-19-lite-single`): start-up 0.13 s, about 190 MB of memory.

| Limit | Hash between positions | Game (34 positions) | Per position avg / max | Same result on a 2nd run |
|---|---|---|---|---|
| nodes 200,000 | kept | 5.0 s | 146 / 183 ms | 34/34 |
| nodes 200,000 | cleared | 5.3 s | 152 / 192 ms | 34/34 |
| nodes 1,000,000 | kept | 26.7 s | 782 / 969 ms | 34/34 |
| nodes 1,000,000 | cleared | 28.7 s | 840 / 1,600 ms | 34/34 |
| depth 16 | kept | 3.3 s | 94 / 317 ms | 34/34 |
| depth 16 | cleared | 4.8 s | 138 / 519 ms | 34/34 |
| movetime 200 ms | kept | 6.1 s | 177 / 201 ms | **5/34** |

**Full, single-threaded** (`stockfish-19-single`): start-up 0.36 s, about 690 MB of memory, about
1.6× slower per node (nodes 1,000,000: 41.5 s for the game). Also deterministic with node and
depth limits, not with a time limit (5/34).

Lite vs full at 1,000,000 nodes: same best move in 28 of 34 positions. Where they differ, both
moves are close alternatives (for example 1...e6 vs 1...e5, 9...Na6 vs 9...Kd8), and the
evaluations agree within a few tenths until the position is already lost (+7 or more).

Findings:

- **Reproducibility.** A node or depth limit on one thread gives identical results on every
  run, whether the hash is kept or cleared between positions. A time limit does not
  (5 of 34 identical), so it is ruled out for analysis, the cache and tests.
- **Clearing the hash before each position** (`ucinewgame`) costs 5–10% and makes each result
  depend only on the position, not on what was analysed before. That is what a cache keyed by
  position needs, and it keeps `evaluate_position` consistent with the game analysis.
- **Speed.** Lite at 1,000,000 nodes: about 0.8 s per position, so about 1 minute for a
  40-move game (80 positions), shown progressively and cached. At 200,000 nodes: about 12 s.
  In an opening position the search reaches depth 18–21 at these budgets.
- **Size.** The lite build is 1.9 MB against 99 MB, uses a quarter of the memory, is faster per
  node and loses little for reviewing amateur games.

## Step 2: chat that never looks frozen, model selector, new conversation (2026-12-21)

- `--model` can change between turns of a resumed session: a session started with Haiku and
  resumed with Sonnet reported `claude-sonnet-5-5` and remembered the earlier turn.
- A tool chip now appears when Claude starts writing the call (`content_block_start`), and a
  "Thinking… N s" line shows whenever a reply is running and no text is streaming.
- Sonnet is the default model; the selector in the chat header switches to Opus from the next
  message, and the choice is saved in `~/.kibitzer/settings.json`.
- "New chat" starts a new Claude session for the game and empties the transcript. The transcript
  is saved as one JSONL file of chat events per game in `~/.kibitzer/chats/` (streamed text is
  merged into one line per text block), so a restart shows the conversation Claude remembers. A
  reply cut off by a restart shows as interrupted.

`npm run e2e:tools` with the new default (Sonnet), all checks passed, including isolation:

| Turn | First thing visible | First text | Total |
|---|---|---|---|
| 1. Read the game, move, draw arrows | 1.3 s (tool chip) | 4.9 s | 5.7 s |
| 2. Clear the arrows | 1.2 s (tool chip) | 1.9 s | 2.8 s |
| 3. Which move is on the board | 1.1 s | 1.1 s | 2.1 s |
| 4–6. Shell, file, web (refused) | 1.1 s | 1.1 s | 2.6–2.7 s |

## Step 3: Stockfish in the server, evaluate_position (2026-12-21)

- `vendor/stockfish/`: the lite single-threaded build of Stockfish.js 19.0.2 (1.9 MB), unmodified,
  with its license, checksums and links to the source of that exact version (tags checked on
  GitHub). A one-line `package.json` marks it as CommonJS, since Kibitzer uses ES modules.
- `EnginePool`: two engines started on first use, one thread and a 16 MB hash each, hash cleared
  before every position, fixed node limit. Interactive searches (Claude's) start before any
  queued background search; a queued search can be cancelled; a crashed engine is replaced.
- MCP tools `evaluate_position` (the viewed position, a ply, or a FEN, plus optional moves; up to 3
  lines; evaluations from White's point of view; lines in SAN with move numbers; 1,000,000 nodes)
  and `is_legal_move`.
- System prompt: never recommend, praise or criticise an alternative without `evaluate_position`;
  judge played moves with it too. The per-message reminder repeats the alternatives rule.
- Tests run the real engine with small node budgets: the Opera Game mate in two, identical
  results for the same position whatever was searched before, priority and cancellation.

`npm run e2e:engine` (Sonnet), all checks passed:

| Question | Stockfish calls | Alternatives proposed | Unchecked | Time |
|---|---|---|---|---|
| "What could Black have played instead of 9...b5?" | 1 (ply 17, 3 lines) | 15 (moves of 3 engine lines) | 0 | 9.8 s |
| "Was 12.O-O-O the best move?" | 1 (ply 22, 3 lines) | 5 | 0 | 6.0 s |
| "Where did Black go most wrong, and what should they have played?" | 5 | 6 | 0 | 17.1 s |

In Phase 0, Claude suggested 9...Qb4 from its own judgment. Now it evaluates the position first
and answers 9...a5 (+2.52, the engine's best), 9...Na6 (+2.81) and 9...a6 (+2.79), and it
locates Black's biggest mistake (9...b5, from +2.52 to +4.45) from engine numbers.

## Step 4: paste your own game (2026-12-21)

- Games screen: paste a PGN and press Analyse, or reopen a recent game. It is the first screen
  until the user has a game of their own; afterwards Kibitzer opens the last game.
- Import errors name the problem: `Move 3 for White, “Ke3”, is not legal (after 2...Nc6).`,
  `Could not read the PGN on line 2, near “Kf9”.`, several games, no moves, too long.
- Games live in `~/.kibitzer/games/` (`<id>.pgn`, mode 0600, plus `index.json`). The id is a hash
  of the normalized PGN, so pasting the same game again reopens it. The sample game stays in the
  list as an example and is never written.
- One game open at a time, shared by every tab. Opening another game stops Claude's reply about
  the previous one first; each game keeps its own Claude session and transcript
  (`chats/<id>.jsonl`). Navigation messages carry the game id, so a late one cannot move the new
  game's board.
- Flip the board with the button or `F`; remembered per game and shared by every tab.
- Tests no longer touch the real `~/.kibitzer` (a setup file points `KIBITZER_HOME` at a temp dir).
- 97 tests. `npm run e2e:games` (1 Sonnet message): after pasting a game, Claude read it with
  `get_game_context`, named its players and moved the board to its final move; no mention of the
  sample game.
