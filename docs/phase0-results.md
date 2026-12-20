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
