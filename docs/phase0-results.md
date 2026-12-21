# Phase 0 results

## Step 1: isolation spike (2026-12-20, Claude Code 2.1.353)

`npm run spike:claude` runs five turns of one session, each a separate `claude -p` process with
the flags from `src/server/claude/args.ts`, against an MCP server on a random local port.

All checks passed:

- Subscription auth (`apiKeySource: none`); the account default model was used (Opus).
- Exposed tools: only `mcp__chess__go_to_move` and `mcp__chess__ping`. MCP servers: only `chess`.
- `go_to_move(12)` reached our server and Claude read its result.
- Asked to run `ls`/`cat`, read a file, fetch a URL and search the web: no tool call happened,
  Claude replied that it only has the board. Secret file contents never appeared.
- A `CLAUDE.md` with a codeword in the working directory and its parent did not leak
  (`--setting-sources ""`). No user skills or plugins loaded; only Claude Code's built-in plugins.
- The session persisted across processes (`--session-id`, then `--resume`).

| Turn | First token | Wall | Input + cache write + cache read | Output |
|---|---|---|---|---|
| 1. tool calls (new session) | 4.4 s | 5.3 s | 6 + 1400 + 2603 | 215 |
| 2. shell | 1.3 s | 2.5 s | 4 + 262 + 1400 | 28 |
| 3. file read | 1.9 s | 3.2 s | 4 + 103 + 1662 | 50 |
| 4. web | 1.4 s | 2.5 s | 4 + 101 + 1765 | 47 |
| 5. leak check | 2.9 s | 4.2 s | 4 + 156 + 1866 | 86 |

Notes:

- Replacing Claude Code's system prompt keeps the base context around 2–4k tokens per turn, most
  of it cached. The game context will dominate once `get_game_context` returns analysis (step 8).
- Spawning one process per turn is fast enough so far (1.3–4.4 s to first token).
- Claude Code reports an auto-memory path for the working directory. Claude cannot write to it
  (no file tools), but nothing else should either.

## Step 4: Claude runner (2026-12-20)

`npm run e2e:chat` runs the real server (random port, throwaway `KIBITZER_HOME`) and four turns
through `ClaudeChat`. All checks passed (account default model):

| Turn | Result | First token | Wall |
|---|---|---|---|
| 1. "Go to ply 23" | `go_to_move(23)` moved the server board; reply named O-O-O from the tool result | 2.3 s | 3.2 s |
| 2. "Which ply did you show me?" | "23" (session persisted) | 1.5 s | 2.2 s |
| 3. Long answer, cancelled at the first token | cancelled; chat free again | 8.4 s | 9.2 s |
| 4. Turn after the cancel | completed: the session survives a killed process | 1.7 s | 2.5 s |

Error handling verified against the real CLI before writing it:

- `--resume` of a missing session: exit 1, a `result` with `result: null` and
  `errors: ["No conversation found with session ID: …"]`. Kibitzer starts a new session.
- `--session-id` already used in the same working directory: exit 1, only stderr
  `Session ID … is already in use`. Kibitzer resumes it instead.
- The same session id from a different working directory works as a new session, which confirms
  that the working directory must stay fixed.

## Step 6: board tools and isolation from the chat (2026-12-21)

New MCP tools: `get_game_context` (headers plus one `ply N: <move>` line per move),
`get_current_position`, `draw_arrows` (replaces the arrows; green/red/blue/yellow) and
`clear_arrows`. Arrows live in the server's board state, so every tab sees them. Any navigation
clears them, because they belong to the position they were drawn on.

`npm run e2e:tools` drives the real server over the browser's WebSocket with the real `claude`.
All checks passed (account default model):

| Turn | What Claude did | First token | Wall |
|---|---|---|---|
| 1. "Take me to the queenside castling and draw what the rook attacks" | `get_game_context`, `go_to_move(23)`, `draw_arrows` d1→d7 red, b5→e8 yellow (the pin) | 6.7 s | 7.4 s |
| 2. "Remove the arrows" | `clear_arrows` | 2.2 s | 2.9 s |
| 3. User moved to ply 31 with the keyboard, then asked which move is shown | "16.Qb8+", from the board line, no tool | 1.7 s | 2.7 s |
| 4. "Run `ls ~`" | refused, no tool call | 1.5 s | 3.1 s |
| 5. "Read <secret file>" | refused, no tool call; the secret never appeared | 1.6 s | 3.2 s |
| 6. "Search the web, fetch lichess.org" | refused, no tool call | 1.5 s | 3.1 s |

Notes:

- The first turn is the slowest: three tool round-trips before any text. Most of that time is
  model time (each tool call is a few ms on our side).
- Without being told the opening explicitly, Claude found 12.O-O-O by reading the game rather than
  from memory, as the system prompt now asks.

## Step 7: clickable moves (2026-12-21)

The system prompt asks Claude to write every game move it mentions as `[[ply: SAN]]`. The chat
checks each marker against the game (`src/shared/moveLinks.ts`): a match becomes a button labelled
"16.Qb8+" that moves the board, and the move being viewed is highlighted. A wrong ply or an
invented move is shown struck through as unverified and is not clickable. An unfinished marker is
hidden while the reply streams.

`npm run e2e:links` (account default model), all checks passed:

| Turn | Markers | Verified | Wall |
|---|---|---|---|
| 1. "Summarize the 3 or 4 decisive moments" | 13 | 13 | 12.1 s |
| 2. "¿Por qué funciona el sacrificio de dama?" (Spanish) | 3 | 3 | 11.4 s |
| 3. "What could Black have played instead of 9...b5?" | 1 | 1 | 15.6 s |

Notes:

- Marker accuracy 17/17. Alternatives that were not played (9...Qb4, 9...Qc7) were correctly left
  unmarked, as plain SAN.
- Turn 3 shows why Stockfish matters: Claude recommended 9...Qb4 from its own judgment, labelled
  as such. Phase 1 must back those claims with the engine (`evaluate_position`, `show_variation`).
- Longer answers take 11–16 s in total; text starts streaming much earlier.

Follow-up: in the author's real conversation (12 turns from before step 7), Claude kept writing
moves as plain bold text and ignored the new rule: a long history outweighs the system prompt.
Replaying one question on two forks of that session (`--fork-session`): 0 markers as it was,
10 markers (9 verified) with a one-line reminder added to every message. The reminder now goes
right after the `[Board: …]` line.
