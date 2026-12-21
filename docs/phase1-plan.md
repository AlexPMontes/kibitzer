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
- Plan limits matter (each message spends the user's Pro/Max quota). The user picks the model,
  can start a new conversation, and nothing spends a message without the user asking.
- The chat never looks frozen: something shows up at once and stays visible until text arrives.
- Out of scope for Phase 1: moving pieces yourself to try ideas (exploration mode), importing
  from chess.com/lichess, puzzles.

## Steps (one commit each)

1. **Stockfish spike (main risk).** Compare the `stockfish` npm package builds (it is 205 MB
   with every build; the lite single-threaded build is a few MB) and a native binary if the user
   has one. Measure, in Node: time per position and for a whole 40-move game at a fixed depth or
   time, memory, and whether repeated runs give the same result. Decide the package, the build
   and the analysis settings. Results in `docs/phase1-results.md`.
2. **Chat that never looks frozen, model selector, new conversation.**
   - Show the tool chip as soon as the tool call starts streaming (not when it ends), and a
     "Thinking…" line with elapsed seconds whenever the turn is running and no text is streaming
     (before the first token and between a tool result and the next text).
   - Model selector in the chat header (Opus / Sonnet; default to be decided). Verify first that
     `--model` can change between turns of a resumed session.
   - "New conversation" button: a new Claude session for the game and an empty transcript.
   - Persist the chat transcript per game to `~/.kibitzer`, so a restart shows the same
     conversation Claude remembers. (Proposed here because the button and several games make
     the in-memory transcript confusing; can be cut.)
3. **Engine service and `evaluate_position`.** A UCI wrapper in the server: one engine process,
   a queue, cancellation, `evaluate(fen, {depth | movetime, multipv})` with unit tests. MCP tools
   `evaluate_position(fen or ply, moves?)` and `is_legal_move`. System prompt rule: never
   recommend an alternative without `evaluate_position`. Check from the chat: asking for an
   alternative to 9...b5 triggers an evaluation before the recommendation.
4. **Paste your own game.** A "paste PGN" screen that opens the analysis view; games stored
   locally in `~/.kibitzer` (never in the repo); one Claude session per game; board orientation
   from the side you played (asked once, or flipped with a button).
5. **Whole-game analysis.** Background analysis of every position when a game opens, progress
   streamed over the WebSocket, results cached on disk by PGN and engine settings.
   Classification from the drop in winning chances, as lichess does (inaccuracy / mistake /
   blunder). Unit tests on the classification.
6. **Analysis UI.** Evaluation bar next to the board, evaluation graph of the game (click to
   jump), move list marked with ?!, ? and ??, all filling in live as the analysis progresses.
7. **Annotated, compact `get_game_context`.** Format as decided above; measure its size on a
   short and a long (80-move) game against the Phase 0 baseline.
8. **`show_variation`.** Claude shows a line that was not played: the board enters the
   variation, the user steps through it, and one click returns to the game. Clickable markers
   for variation moves. This is the step most likely to grow; fallback if it does: show only
   the final position with arrows.
9. **Game summary on demand.** A "Summarize this game" button once the analysis finishes, rather
   than an automatic message, so opening a game never spends a message. The summary names the
   3–4 decisive moments as clickable moves.
10. **Measurement.** Rerun the step 8 script on the annotated context, Opus vs Sonnet: latency,
    context size, cost, ply and link accuracy, and how many alternative moves Claude proposes
    with and without checking them with `evaluate_position` (target: none unchecked).

## Open questions for the author

- Default model: the account's default (today Opus) or Sonnet, with Opus one click away?
- Step 2 also persists the chat transcript: keep it there or postpone it?
