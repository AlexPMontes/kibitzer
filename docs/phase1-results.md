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

## Step 5 (part 1): move classification and the node budget (2026-12-21)

Classification (`src/shared/classify.ts`) follows lichess's rules: the drop in winning chances
(`2 / (1 + e^(-0.00368208·cp)) − 1`, in [−1, 1]) of 0.1 / 0.2 / 0.3 makes an inaccuracy /
mistake / blunder; allowing or losing a forced mate has its own rules; the engine's best move is
never marked.

`npm run spike:budget` analyses every position of three public games (Morphy 1858, Deep Blue vs
Kasparov 1997 game 6, Kasparov vs Topalov 1999) with 2 engines and compares the classifications
with a reference budget. Apple M4, Stockfish 19 lite, ~1,000k nodes/s per engine.

Against 1,000,000 nodes (evaluate_position's budget):

| Game | Nodes | Time | Mistake/blunder changes | Inaccuracy changes | Mean eval Δ | Same best move |
|---|---|---|---|---|---|---|
| Morphy 1858 (33 plies) | 300,000 | 4.0 s | 2 | 1 | 0.45 | 29/34 |
| Morphy 1858 | 500,000 | 6.7 s | 3 | 1 | 0.14 | 30/34 |
| Deep Blue vs Kasparov (37 plies) | 300,000 | 5.3 s | 0 | 3 | 0.17 | 30/38 |
| Deep Blue vs Kasparov | 500,000 | 8.9 s | 1 | 3 | 0.14 | 34/38 |
| Kasparov vs Topalov (87 plies) | 300,000 | 10.7 s | 1 | 5 | 0.47 | 76/88 |
| Kasparov vs Topalov | 500,000 | 17.8 s | 0 | 3 | 0.30 | 81/88 |

1,000,000 itself against 2,000,000 (`KZ_REFERENCE=2000000 KZ_BUDGETS=1000000`):

| Game | Time at 1M | Mistake/blunder changes | Inaccuracy changes | Mean eval Δ | Same best move |
|---|---|---|---|---|---|
| Morphy 1858 | 13.6 s | 2 | 1 | 0.15 | 32/34 |
| Deep Blue vs Kasparov | 17.8 s | 0 | 0 | 0.15 | 33/38 |
| Kasparov vs Topalov | 35.8 s | 1 | 2 | 0.27 | 76/88 |

One of the author's own games (59 plies, not in the repo) showed the same pattern: 300k changed
2 mistake/blunder labels, 500k 3, and 1M against 2M 4.

Findings:

- No budget leaves the labels unchanged, not even 1M against 2M: a move whose loss sits near a
  threshold flips between neighbouring labels (mistake ↔ blunder) with any change of budget. The
  "no change against 1M" criterion of the plan cannot be met by any budget.
- Most changes are one level apart. Two or more levels apart: 300k twice (15...Nxd7 inaccuracy →
  blunder; 24.Rxd4, Kasparov's famous sacrifice, good → mistake), 500k never, 1M against 2M
  twice (6...Nf6 blunder → inaccuracy; 31...Kxa3 blunder → good).
- Time is linear in nodes: at 1M, 0.41 s per position with 2 engines here, so a 40-move game
  (81 positions) takes ~33 s, and 3–4× that on an older laptop. Node limits give the same result
  on every machine; a slower one only waits longer.

## Step 5 (part 2): whole-game analysis at 1,000,000 nodes (2026-12-21)

Decision after part 1: one budget for everything, 1,000,000 nodes, the same as
evaluate_position, so the evaluation bar, the classifications and what Claude is told come from
the same searches. Optimizations (for example a quick first pass) only if it feels slow in use.

- `GameAnalysis` queues every position of the open game in the background (Claude's searches
  go first), streams each result over the WebSocket (`analysis.position`), and saves it to
  `~/.kibitzer/analysis/<game id>.json` with the engine build and the budget. Reopening a game
  reuses the file; a different engine or budget analyses again. Opening another game stops the
  analysis, keeping what is done, and it resumes next time.
- Game-over positions (mate, stalemate, insufficient material) are known without the engine.
- `evaluate_position` on an analysed position, with one line, answers from the analysis. Its
  output is identical to a fresh search (tested), in 8 ms instead of ~0.8 s. With 2–3 lines it
  still searches, and the first line's evaluation can then differ slightly (MultiPV changes the
  search).
- 2 engines, or 1 on machines with 2 threads or fewer.
- Minimal progress indicator under the game header ("Stockfish is analysing the game · 23/61");
  the evaluation bar, graph and move marks are step 6.
- Through the server, the author's 59-ply game took 23.3 s on the M4.
- 115 tests (analysis tests use 20,000 nodes); the other server tests turn the analysis off.

## Step 7: annotated, compact `get_game_context` (2026-12-22)

Done before step 6: using the app, Claude needed 6–7 `evaluate_position` calls to answer "what did
I do well?" because the context had no analysis, and once credited the user with the opponent's
move (42...Rxd6).

- One line per move: `ply 46: 23...Rf7 you +0.00 ?? best Kh7`. The eval after the move (White's
  point of view, as everywhere), `you`/`opp`, `top` when it was the engine's first choice,
  ?!/?/?? and the engine's move instead of each marked one. Pending moves have no eval, and the
  header says how many positions are done.
- A header with how to read the lines and the error counts per player. A first real run showed
  two misreadings (a move's effect measured against an earlier line; a `best` on the opponent's
  move read as the user's alternative); two guide sentences fixed both on the rerun.
- The user's side: flipping the board sets it; a new game whose player matches a name the user
  played as in another saved game is recognised and the board turns by itself; otherwise it is
  unknown and Claude sees White/Black. The sample game is never the user's.
- Size, against the move-list-only context: the 59-ply game 1,169 → 2,919 characters, the 104-ply
  game 1,887 → 4,087 (≈1,100 of them the fixed reading guide). Per move it grows from ~18 to
  ~29 characters (1.6×); in total it is above the planned 2× on short games because of the guide,
  ~1,000 tokens at most.
- `npm run e2e:context -- <game.pgn> white|black` (real Claude, 2 messages; the game is copied to a
  temporary folder). On the author's 104-ply game with Sonnet, after the analysis (40.5 s):
  "which key moves did I play well?" took 1 tool call (get_game_context) and 8.9 s, against 6
  `evaluate_position` calls before; "where did I lose the advantage?" took 0 evaluations. Every
  move credited to the user was theirs, and every number matched the analysis.
- Still unsupported: the *why* of a move. Claude still invents explanations such as "the bishop
  and f7 were weak" or "it pins the king". Board facts in the tool results (attacked pieces,
  material) are a later step.

## Step 6: analysis UI (2026-12-22)

- Evaluation bar left of the board: White's share is White's winning chances (lichess's curve,
  so +8 and +15 look alike), it turns with the board, the number sits at the better side's end
  ("1.7", "M3", "1-0"), and an unanalysed position shows a dimmed half bar with no number.
- Move list marks ?! / ? / ?? in lichess's colours, with "Mistake. Best was Kh7." on hover;
  "top" is not drawn (Claude sees it).
- Evaluation graph above the move list: hand-written SVG of the winning chances, a dot per marked
  move, the current move as a line; click or drag to go to a move, hover for "22...Qd7? -3.01".
  Gaps in the analysis split the curve.
- Everything comes from the same `annotateGame` as Claude's context, recomputed in the browser as
  positions arrive. The progress is now "Stockfish 23/61 · " at the start of the details line,
  kept to one line so the panel does not jump when it disappears.
- Checked in the browser with copies of the author's two games (one flipped to Black), at
  1280×800 and 1100×680, with the analysis filling in live.
- `KIBITZER_WEB_PORT` (default 5173) runs a second dev copy next to another one.

## Step 8: `show_variation` (2026-12-22)

- New tool `show_variation(from_ply, moves)`, with the same position convention as
  `evaluate_position`: an alternative to the move at ply N starts from ply N-1. The server plays
  every move (SAN or UCI; move numbers such as "14." are ignored, so a line from
  `evaluate_position` can be passed as it is) and rejects illegal lines, lines over 16 plies, and
  lines whose first move is the game's own move (those are game moves: `go_to_move`).
- The board state keeps the last variation and how many of its moves are shown. Claude's other
  tools see it: `get_current_position` and the board line of each message describe it, and
  `evaluate_position` without arguments evaluates the variation position. `go_to_move` and any
  navigation in the game leave it; it stays listed so it can be opened again.
- In the browser the variation is listed in parentheses under the move it replaces, with
  clickable moves. A new one plays move by move (700 ms) and Claude's arrows appear at its end.
  ←/→ step through it, ← from its first move or Esc or "↩ Back to the game" go back to where it
  branches. The chat chip "▶ Variation 13...Nd4 14.c3 …" plays it again. The bar stays pending in
  variations (evaluating them is step 9), and the chat header says "variation 16...Bb6".
- Real Sonnet run on the author's game ("why was 13...Na5 a blunder? show me what I should have
  played and how I get punished"): the first run showed 14.b4, the move actually played, as a
  "variation" and only offered the better move. After rejecting game moves and telling Claude to
  show lines instead of offering them, the rerun (11 s, 4 tool calls) showed 13...Nd4 14.c3 Nxf3+
  15.gxf3 c6 16.Bb3 Bb6, Stockfish's line. Its explanation still invents a detail ("Nd4 attacks
  the bishop on d5"), the known gap that board facts in the tools should close.

## Step 8b: board facts, `describe_position` (2026-12-22)

- Claude invented the tactics behind its explanations ("13...Na5 attacks the bishop on d5"): the
  numbers and lines came from tools, the attacks from imagining the board. New tool
  `describe_position` (same position arguments as `evaluate_position`, instant, no engine)
  returns facts computed with chess.js: what the last move did (new attacks, check, fork,
  discovered attacks, or "attacks no enemy piece"), each side's attacked pieces with attackers
  and defenders (hanging, attacked by a cheaper piece), pins against king and queen, and
  material. The system prompt allows claims about attacks, defences, pins, forks and hanging
  pieces only when this tool or a Stockfish line shows them.
- Left out on purpose: exchange calculation (the eval covers it), king safety, pawn structure.
- Real Sonnet runs with the author's two questions about 13...Na5 and the final mate: Claude
  called `describe_position` on its own each time. The first run still sold Na5 as "the idea of
  attacking the d5 bishop"; with the explicit "attacks no enemy piece" fact and a prompt line
  saying unlisted attacks do not exist, the rerun said the knight on a5 attacked nothing, named
  the pawn fork on a5 and c5, and the pin of Nf3 (13 s, Stockfish's 13...Nd4 line on the board).
  Sonnet sometimes passes numbers as strings ("25"), which the tool schema rejects; it retries.
- Follow-up: Claude still described moves it had not looked up (it called 13...Na5 / 14.b4's
  pieces "pinned" after reading only the position before), and the "unlisted attacks do not
  exist" rule made it take back true claims ("14.b4 wins a piece"). Now `go_to_move`,
  `show_variation`, `get_current_position` and `evaluate_position` return the position's
  `boardFacts` too, and the prompt says a fork of two pieces wins one and not to retract a claim
  no tool contradicts. One run also showed Sonnet passing plies as strings ("26") and giving up on
  the tools after the schema errors, so whole-number inputs now accept digit strings.
- Rerun of the author's three questions (false premise "Na5 attacked the d5 bishop", why 13...Na5
  was a blunder, the mate): every factual claim checked against the analysis and the board was
  right, including "Nd4, supported by e5 and Bc5" and "two minor pieces for rook and pawn" in
  Stockfish's line after 14.b4. 12-16 s per answer.

## Step 9: try your own moves (2026-12-22)

- Where you are in a variation now shows: the move on the board is highlighted in the variation
  row (a CSS rule had been resetting it) and the banner starts with a counter, "2/4 instead of
  32.Rf3".
- The board takes moves. A dropped piece follows the game if it is the game's next move, steps
  on in the variation if it is the variation's next move, and otherwise branches off: a new
  variation from the game, or the shown part of the current one plus the move (as on lichess).
  The browser shows it at once; the server re-checks it (`board.playMove`, with the FEN the user
  saw, so a move on a position the board has left is ignored). Pawns promote to a queen.
  Variations can be 30 plies long.
- The server evaluates the position the board shows in any variation (the user's or Claude's) at
  the usual 1,000,000 nodes, cancelling searches the user has moved past, and remembers the
  results; `evaluate_position` reads the same cache. The bar shows "…" for under a second, then
  the evaluation.
- Browser check on the author's white game: Rfb8 instead of 32.Rf3 showed +3.48 at once; Qf7,
  stepping back, Qe7 instead (line rewritten), Esc back to the game and playing the game's own
  32.Rf3 (just follows the game) all behaved. Asked "I moved Rfb8 instead of Rf3, how is it? how
  do I go on?", Sonnet saw the variation, extended it with Stockfish's line (Qf7 R1b7 Be7 Ra8
  Qf6 Raa7) and explained the pins on the seventh rank correctly.
- `evaluate_position` with `lines` 2 or 3 ran a multi-line search, whose first line can score
  the best move differently from the one-line evaluation the bar shows (+2.8 against +3.48 for
  Rfb8). Now the first line is always the one-line evaluation (from the game analysis, the
  variation cache, or a one-line search that is then kept for the bar); the other lines come from
  the multi-line search. While a position is being evaluated the bar keeps its height (without
  the number) instead of jumping to the middle.

## Step 10: game summary on demand (2026-12-22)

- "Summarize this game" button in the empty chat, enabled once Stockfish has analysed every
  position ("Available when Stockfish finishes (23/61)" until then); opening a game never spends
  a message. It sends `chat.summarize` with the browser's language; the user sees "Summarize this
  game", and Claude gets an instruction instead: result and how it was decided, the 3 or 4
  decisive moments as clickable moves with what was better, one or two lessons, no variation for
  every moment.
- The server picks the candidate moments from the analysis: the six moves that cost their player
  the most winning chances (at least 10 points), each with whose move it was, the chances before
  and after, its mark and the engine's move instead. Claude picks from them, so it does not have
  to search 60 moves for the turning points.
- Real Sonnet run on the author's white game (browser in English, so the summary came in
  English): 8 tool calls, four moments (15.Rad1 and the trapped bishop, 29...Bg5 and 30.Qxf8+,
  32.Rf3 instead of Rfb8, the queen left on b5), two lessons; every number and claim checked
  against the analysis was right.

## Step 11: measurement (2026-12-22)

`npm run measure` now runs through the server the app runs (`startServer` and the WebSocket, with
a wrapper around `runClaudeTurn` that reads Claude's stream): analysis, board facts, variations
and the summary button included. Sample game, a throwaway home per model, nine messages: (1) the
summary button, (2–6) the Phase 0 messages ("White's 12th move" → 23, "Black's 16th" → 32, the
queen sacrifice → 31, "what just happened?" at 19, "back to 4...Bxf3" → 8), (7) the user plays
5.gxf3 instead of 5.Qxf3 on the board and asks about it, (8) "why is 9...b5 bad?" and (9) "what
should Black have played instead of 10...cxb5?" (the two moves that cost the most, picked from
the analysis). "Unchecked" lists moves Claude wrote outside markers that no prompt or tool result
of the conversation contained (moves with a piece letter, a capture, castling or a move number;
bare pawn moves and Spanish piece letters are not detected, so the replies were also read by
hand).

**Sonnet 5.5**:

| # | First token | Total | API calls | Context | Output | Cost | Tools | Board | Links | Unchecked |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 14.7 s | 15.4 s | 4 | 10,423 | 1,783 | $0.047 | get_game_context, describe_position ×4, evaluate_position, go_to_move, draw_arrows | ply 20 | 9/9 | 0 |
| 2 | 3.5 s | 4.3 s | 2 | 12,032 | 266 | $0.009 | go_to_move(23) | 23 ✓ | 1/1 | 0 |
| 3 | 3.8 s | 4.6 s | 3 | 12,969 | 245 | $0.009 | go_to_move(32), draw_arrows | 32 ✓ | 2/2 | 0 |
| 4 | 7.8 s | 8.6 s | 3 | 14,553 | 794 | $0.016 | go_to_move(31), is_legal_move, draw_arrows | 31 ✓ | 3/3 | 0 |
| 5 | 4.3 s | 5.2 s | 2 | 15,202 | 423 | $0.009 | draw_arrows | 19 | 3/3 | 0 |
| 6 | 3.0 s | 3.8 s | 2 | 16,105 | 205 | $0.007 | go_to_move(8) | 8 ✓ | 3/3 | 0 |
| 7 | 8.8 s | 9.6 s | 3 | 18,019 | 930 | $0.019 | evaluate_position(8 + gxf3, 2 lines), show_variation | variation 4/4 | 1/1 | 0 |
| 8 | 6.1 s | 6.8 s | 3 | 20,234 | 647 | $0.018 | evaluate_position, describe_position, go_to_move(18), draw_arrows | 18 | 4/4 | 0 |
| 9 | 7.4 s | 8.1 s | 3 | 22,239 | 774 | $0.019 | show_variation ×2 (Qb4+ line) | variation 8/8 | 1/1 | 0 |

**Opus 5.5**:

| # | First token | Total | API calls | Context | Output | Cost | Tools | Board | Links | Unchecked |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 10.5 s | 11.3 s | 2 | 7,895 | 963 | $0.060 | get_game_context, describe_position, go_to_move | ply 20 | 12/12 | 0 |
| 2 | 4.7 s | 5.4 s | 2 | 9,400 | 246 | $0.016 | go_to_move(23) | 23 ✓ | 3/3 | 0 |
| 3 | 4.5 s | 5.3 s | 2 | 10,113 | 214 | $0.012 | go_to_move(32) | 32 ✓ | 3/3 | 0 |
| 4 | 7.6 s | 8.5 s | 3 | 12,243 | 536 | $0.028 | go_to_move(31), describe_position, evaluate_position, draw_arrows | 31 ✓ | 3/3 | 0 |
| 5 | 7.3 s | 8.0 s | 2 | 13,835 | 512 | $0.023 | describe_position, evaluate_position | 19 | 4/4 | 0 |
| 6 | 4.3 s | 5.2 s | 2 | 14,851 | 238 | $0.016 | go_to_move(8) | 8 ✓ | 3/3 | 0 |
| 7 | 9.2 s | 10.1 s | 2 | 16,795 | 618 | $0.028 | evaluate_position ×2 | variation 1/1 | 1/1 | 0 |
| 8 | 9.0 s | 9.7 s | 2 | 19,263 | 749 | $0.034 | go_to_move(18), evaluate_position, describe_position, draw_arrows | 18 | 4/4 | 0 |
| 9 | 5.8 s | 6.6 s | 2 | 20,480 | 469 | $0.023 | show_variation (Qb4+ line) | variation 8/8 | 1/1 | 0 |

Start-up (spawn → MCP connected) was 0.3–0.5 s for every message, as in Phase 0. Totals for nine
messages: Sonnet $0.152, Opus $0.240.

Findings:

- **Accuracy.** Both models took the board to the right ply every time (10/10), every clickable
  move was right (Sonnet 27/27, Opus 34/34), and no alternative was unchecked (target met). Every
  evaluation, best move, line, pin and material count in the replies was checked by hand against
  the analysis, `evaluate_position` and `describe_position`, and was right. Two nits: Opus said
  5.Qxf3 "gave +1.56" (the one-line evaluation of the position before it; the analysis has +1.69
  after it, both are Stockfish's), and both said "your king" on the sample game, where the user's
  side is unknown.
- **The summary works without guidance beyond the candidates.** Both picked 6...Nf6, 9...b5 and
  10...cxb5 with the right evals and best moves; Sonnet closed with the queen sacrifice, Opus with
  15...Nxd7 (mate in 2, Qxd7 instead). Sonnet checked more first (7 tool calls, 14.7 s to the
  first token, while the board moves and the tool chips show); Opus 3 calls.
- **The user's own move (7).** Both evaluated gxf3 (+1.10 against +1.69) and explained the
  doubled pawns and the e5 pawn left hanging (a board fact); Sonnet also played Stockfish's
  answer 5...Nc6 6.c3 Nxe5 on the board.
- **Context.** The base is now about 8–10k tokens (system prompt with board facts and variations,
  eight tools, the annotated game: 1,926 characters for this 33-ply game), against 3k in Phase 0,
  and history adds 1–2k per message. It is cached after the first message, so it costs little;
  "New chat" still matters for long conversations.
- **Cost.** The Phase 0 messages (2–6) cost Sonnet $0.050 (Phase 0: $0.039) and Opus $0.095
  (Phase 0: $0.107): about the same, despite the larger context. Over the whole script Opus cost
  1.6× Sonnet (3× in Phase 0), because Sonnet makes more tool calls and writes longer replies.
- **Decision: Sonnet stays the default.** Same accuracy, cheaper, and as fast or faster except on
  the summary. Opus writes slightly richer explanations (move 9: why the exchange of queens also
  unpins f6) and stays one click away.

Correction: the script took Claude's reply from the `result` message, which only keeps the text
after the last tool call. Both models usually call their tools before writing, so the replies
read above were whole, but the Links column could undercount; the script now joins all the text.

## Step 11 follow-up: a faster summary (2026-12-22)

The summary was the slowest message (Sonnet 14.7 s to the first token) and the one a demo shows
first. Each candidate now carries what Sonnet used to fetch with tools before writing: what the
move did, what it left hanging or pinned, Stockfish's line and answer after it, and for marked
moves the better move with what it does and its line (all from the stored analysis and
`positionFacts`; nothing new is searched, and nothing is added to the analysis itself). The
instruction also gives the result, how the game ended and the error counts, asks Claude to write
first and take the board to the key moment at the end with one `go_to_move`, and the system
prompt no longer insists on `get_game_context` when the message already has the analysis.

`KZ_STEPS=1 KZ_RUNS=3 npm run measure`, summary only, sample game (time to first token, tool
calls, cost):

| | Run 1 | Run 2 | Run 3 | Mean |
|---|---|---|---|---|
| Sonnet before | 15.6 s, 8 tools, $0.048 | 17.7 s, 10 tools, $0.043 | 13.0 s, 7 tools, $0.031 | 15.4 s, $0.041 |
| Sonnet after | 8.9 s, 1 tool, $0.027 | 5.6 s, 1 tool, $0.022 | 5.9 s, 1 tool, $0.024 | 6.8 s, $0.024 |
| Opus after | 4.0 s, 1 tool, $0.066 | | | |

- With the facts alone (first attempt) Sonnet still called `get_game_context` and
  `describe_position` for the opponent's answer, then moved the board and drew arrows before
  writing: 13.7 s on average. A timeline per message showed where the time went: each tool call
  is another round of thinking. Adding the answer's facts, writing first and the system prompt
  exception brought it down to the numbers above.
- The prompt grows by about 2,000 characters on this game (two candidates); the context of the
  message went down (8.4–8.9k tokens against 9.7–11.4k) because the tool results are gone.
- All four summaries were right: evals as written, Na6 and Qb4+ as the better moves, the pinned
  f6 knight, "Morphy made no inaccuracy" from the error counts. On this game only two moves pass
  the 10-point threshold, so the summaries now have two moments plus the final combination;
  before, Claude added 6...Nf6 from `get_game_context`.
