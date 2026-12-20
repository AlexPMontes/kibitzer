# Phase 0 plan: risk prototype

Goal: a board with a loaded game, a chat, and Claude Code (the user's subscription, no API key)
moving the board to a move and drawing arrows when asked.

## Decisions

- Spawn `claude -p` directly (no Agent SDK). Output `stream-json` with partial messages.
- One Claude session per game: `--session-id <uuid>` on the first turn, `--resume <uuid>` after.
- Claude runs in a fixed, empty, neutral working directory (`~/.kibitzer/claude-cwd`). Sessions
  are stored per working directory, so it must not change between turns. Never the repo directory.
- Coach instructions go in `--system-prompt` (replaces Claude Code's coding-agent prompt).
- Isolation flags: `--tools ""` (no built-in tools: no Bash, no file access, no web),
  `--strict-mcp-config` (only our MCP server), `--setting-sources ""` (ignore user/project
  settings, hooks and plugins), `--disable-slash-commands`, `--permission-mode dontAsk`,
  `--allowedTools "mcp__chess__*"`. `--allowedTools` only pre-approves; it does not restrict.
  Never `--bare`: it disables subscription (OAuth) auth.
- Our MCP server runs inside the local Node server (Streamable HTTP at `/mcp`), authenticated with
  a random bearer token per session, passed through a temporary `--mcp-config` file.
- The server owns board state. The frontend applies navigation optimistically and reconciles with
  the server's broadcast, so keyboard navigation feels instant.
- Stockfish (Phase 1) runs in the local server, the single source of truth for evaluations.
- License: GPL-3.0-or-later.

## Steps (one commit each)

0. Scaffold: Vite + React, Node server, strict TypeScript, GPL-3.0. Done.
1. Spike (main risk): MCP server with `ping` and a stub `go_to_move`, plus a script that runs
   `claude` with the real flags. Checks: the only tools exposed are `mcp__chess__*`; asking it to
   run `ls`, read a file or fetch a URL fails; no CLAUDE.md, memory or personal MCP servers leak
   in; it calls `go_to_move` and gets the result. Record the stream as a test fixture.
2. Board: chessground + chess.js, hardcoded PGN, move list, keyboard navigation.
3. WebSocket + shared protocol (zod). Server-owned board state, optimistic navigation in the
   frontend. Check: two tabs stay in sync and arrow keys feel instant.
4. Claude runner: argument builder (unit tested), stream parser (tested on the fixture), persistent
   session per game, cancellation.
5. Chat UI: streaming text, tool-call chips, context header
   ("Claude Code · your game vs X · move N").
6. Real tools: `go_to_move`, `draw_arrows` / `clear_arrows`, `get_current_position`,
   `get_game_context` (PGN only). Repeat the isolation checks from the chat UI. Phase 0 goal met.
7. Clickable moves: `[[<ply>: <SAN>]]` markup for mainline moves, parsed by the frontend; moves
   that don't match the game render as unverified text, never as links. Variations come later.
8. Measurement: scripted prompts on a fixed game. Record per message: latency to first token, tool
   call accuracy (correct ply), and usage (input / cached / output tokens from the `result`
   message, context size of `get_game_context`). Decide per-turn process vs long-lived process.
   Write results to `docs/phase0-results.md`.
