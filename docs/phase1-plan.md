# Phase 1 plan: MVP

Goal: paste one of your games, Stockfish analyses it in the local server, and Claude explains it
on the board with engine-backed facts: clickable moves, evaluations, refutations shown as
variations.

## Decisions

- Stockfish runs in the local Node server, the single source of truth for every evaluation shown
  to the user or to Claude. Package and settings are decided by the step 1 spike.
- Principle 3 becomes a hard rule: Claude never recommends an alternative move without checking
  it first with `evaluate_position`. Moves it has not verified are not presented as better.
- Compact game context. `get_game_context` sends per ply only the move, the evaluation and the
  classification, plus the engine's best move only for inaccuracies, mistakes and blunders.
  Full lines come on demand from `evaluate_position` and `show_variation`. Phase 0 measured about
  22 characters per ply; the annotated context should stay within about 2× that.
- Plan limits matter (each message spends the user's Pro/Max quota). Sonnet is the default model
  (about 3× cheaper than Opus with the same board and move accuracy in Phase 0); Opus is one
  click away and the last choice is remembered. The user can start a new conversation, and
  nothing spends a message without the user asking.
- Engine results must be reproducible, so the cache and the tests can be trusted. The spike
  compares a fixed node limit on one thread (`go nodes N`, deterministic) with time and depth
  limits. What `npx` installs must not be 205 MB.
- The chat never looks frozen: something shows up at once and stays visible until text arrives.
- Out of scope for Phase 1: importing from chess.com/lichess, puzzles.

## Steps (one commit each)

1. **Stockfish spike (main risk).** Compare the `stockfish` npm package builds (it is 205 MB
   with every build; the lite single-threaded build is a few MB) and a native binary if the user
   has one. Measure, in Node: time per position and for a whole 40-move game, memory, and whether
   repeated runs give the same result, with a fixed node limit on one thread (`go nodes N`)
   against depth and time limits. Decide the package, how to ship it without installing 205 MB,
   and the analysis settings. Results in `docs/phase1-results.md`.
2. **Chat that never looks frozen, model selector, new conversation.**
   - Show the tool chip as soon as the tool call starts streaming (not when it ends), and a
     "Thinking…" line with elapsed seconds whenever the turn is running and no text is streaming
     (before the first token and between a tool result and the next text).
   - Model selector in the chat header: Sonnet by default, Opus one click away, the last choice
     remembered. Verify first that `--model` can change between turns of a resumed session.
   - "New conversation" button: a new Claude session for the game and an empty transcript.
   - Persist the chat transcript, minimally: one JSONL file of chat events per game in
     `~/.kibitzer`, so a restart shows the same conversation Claude remembers.
3. **Engine service and `evaluate_position`.** Approved after the spike: the lite single-threaded
   build vendored in `vendor/stockfish/` (license, exact version and a link to that version's
   source), a fixed node limit, hash cleared before each position. A UCI wrapper in the server:
   a small pool of engines (one thread and a small hash each, so they stay deterministic and
   memory stays low), a priority queue where Claude's `evaluate_position` jumps ahead of the
   background game analysis, cancellation, `evaluate(fen, {depth | movetime, multipv})` with unit tests. MCP tools
   `evaluate_position(fen or ply, moves?)` and `is_legal_move`. System prompt rule: never
   recommend an alternative without `evaluate_position`. Check from the chat: asking for an
   alternative to 9...b5 triggers an evaluation before the recommendation.
4. **Paste your own game.** A "paste PGN" screen that opens the analysis view; games stored
   locally in `~/.kibitzer` (never in the repo); one Claude session per game; board orientation
   from the side you played (asked once, or flipped with a button).
5. **Whole-game analysis.** Background analysis of every position when a game opens, progress
   streamed over the WebSocket, results cached on disk by PGN and engine settings.
   Classification from the drop in winning chances, as lichess does (inaccuracy / mistake /
   blunder). Unit tests on the classification. Positions are analysed in parallel on 2–3
   engines. Node budget decided with data: compare the classifications of the sample game at
   300,000, 500,000 and 1,000,000 nodes and use the lowest budget that does not change them for
   the game analysis; `evaluate_position` keeps 1,000,000.
6. **Analysis UI.** Evaluation bar next to the board, evaluation graph of the game (click to
   jump), move list marked with ?!, ? and ??, all filling in live as the analysis progresses.
   **Demo point:** record the video here, without waiting for the end of the phase.
7. **Annotated, compact `get_game_context`.** Format as decided above; measure its size on a
   short and a long (80-move) game against the Phase 0 baseline.
8. **`show_variation`.** Claude shows a line that was not played: the board enters the
   variation, the user steps through it, and one click returns to the game. Clickable markers
   for variation moves. This is the step most likely to grow; fallback if it does: show only
   the final position with arrows.
9. **Try your own moves.** Dragging a piece on the board opens a variation from that position
   (built on step 8's variation mode), with Stockfish's evaluation at once. Asking Claude about
   it is optional: Claude sees the variation through `get_current_position`.
10. **Game summary on demand.** A "Summarize this game" button once the analysis finishes, rather
   than an automatic message, so opening a game never spends a message. The summary names the
   3–4 decisive moments as clickable moves.
11. **Measurement.** Rerun the step 8 script on the annotated context, Opus vs Sonnet: latency,
    context size, cost, ply and link accuracy, and how many alternative moves Claude proposes
    with and without checking them with `evaluate_position` (target: none unchecked).

## Answered questions

- Default model: Sonnet, Opus one click away, last choice remembered.
- Persist the chat in step 2, minimally (one JSONL per game).
