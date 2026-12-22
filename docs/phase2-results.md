# Phase 2 results

## Step 0: terms and name (2026-12-22)

Not legal advice: a reading of the public pages on this date. They have changed several times in
2026, so check them again just before launch.

**Name.** `kibitzer` is not taken on npm.

**What Anthropic's pages say**

- [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance): Anthropic does not
  permit third-party developers "to offer Claude.ai login into their own applications, or to route
  requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users", nor to
  collect or store credentials. Developers building products "should use API key authentication".
- The same page says this does not "prevent an end user from signing in to the unmodified Claude
  Code binary with their own Claude subscription". Running Claude Code in a product requires the
  Commercial Terms, the unmodified binary, every built-in sign-in method left available, and each
  user paying for their own usage.
- [Agent SDK with a Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan):
  `claude -p` signed in with a plan counts against the plan's limits. A change to that was
  announced for June 2026 and paused.
- Names: a product may say in plain text that it runs Claude Code, but not use Anthropic's names
  or logos in its own name or logo, or suggest an endorsement.

**How Kibitzer stands**

- In its favour: it launches the `claude` the user installed, unmodified, on their own computer;
  it has no login, never reads or stores credentials, and does not resell usage.
- Unclear: whether an app that launches `claude -p` counts as "routing requests through plan
  credentials on behalf of users". The pages do not address a local open source app like this one.
- Practical risk: Anthropic can enforce without notice, and another agent's users report since
  November that its turns are refused as third-party usage (second-hand; `claude -p` reportedly
  still works).

**Consequences for the launch**

- Ask Anthropic before announcing it.
- Kibitzer uses whatever sign-in the user's Claude Code has. Document the API key as an equal
  option, and check in step 3 that it works (`--setting-sources ""` skips keys configured in
  Claude Code's settings files).
- Do not promise "use your subscription" as the headline; say that it runs your own Claude Code.
- Never add a login screen or handle tokens.

## Step 1: import from chess.com (2026-12-22)

- The games screen asks for the chess.com username once and lists the last 50 standard games
  (opponent, rating, side, result, time control, date), with "Load more". Opening one saves it
  and shows the board from the user's side. Pasting a PGN is still there, below.
- The server asks chess.com's public API, one request at a time. Finished months are downloaded
  once; for the current one it asks only whether it changed (ETag). Everything is kept in
  `~/.kibitzer/chesscom`, and shown with a notice when chess.com cannot be reached.
- The user's picture is downloaded by the server from chess.com's image server only, at most once
  a day, and reaches the browser as a data URL, so the browser never contacts chess.com.
- The username tells the user's side in every game it appears in, pasted ones included.
- A game that was pasted before is recognised by its players, moves and date (within a day, for
  time zones), so it keeps its analysis and chat.
- Checked in the browser with a public account: 50 and then 100 games, picture, unknown username,
  and opening a game played as Black.
- Left for step 2: the opponent's picture (one more request per player), which games are already
  analysed, and chess.com's accuracies (kept in the saved months, not shown).

### Clocks and the final position (2026-12-22)

- Real use showed the summary missing that a game lost on time was still winning. It now gets the
  final position's eval, each player's last clock, the user's slowest moves and, for each decisive
  moment, how long the move took. `get_game_context` shows the clock next to every move.
- The times come from the `[%clk]` comments of chess.com and lichess PGNs. Without them, or with a
  time control the app cannot read, nothing is guessed: the time per move, or all of it, is left out.
- Checked by running the new summary prompt once with Sonnet on that game: it opens with the loss on
  time in a winning position, and points out a blunder played in 3.5 s with 3:46 left.

## Step 2: games list (2026-12-22)

- The chess.com list is the main one. Analysed games show the user's blunders and mistakes, and
  unfinished analyses how far they got. "Other games" has only those not in that list, and pasting
  a PGN is behind a button once there is a username.
- A saved game remembers its chess.com id. Games pasted before are recognised (players, date and
  moves) the first time the list loads.
- The players are above and below the board: picture, name, rating and, if the PGN has clocks, the
  time left at the move shown. In a variation the clocks stay at the move it starts from.
- Pictures are asked for only in games known to be in the user's chess.com list, one request at a
  time, and kept for a day. Opening any other game contacts nobody.
- Left out: chess.com's accuracies (10 of 81 games this month had them), search and filters.
- Checked with the tests, the web build, and the server on a copy of real data without network: the
  four games opened so far were matched to the list. The new layout was not looked at in a browser.

## Step 3: one-command install

- `kibitzer` starts one server on one port (4848, or the next free one) with the built web app, and
  opens the browser. Options: `--port`, `--no-open`, `--version`, `--help`.
- The package has no dependencies: Vite bundles the server into one file, with the licences of what
  it contains. 1.7 MB to download, 3.8 MB installed. It starts in about 0.2 s.
- Start-up says whether Claude Code is there and logged in. Without it the board and Stockfish still
  work, and the chat explains how to log in when a message is sent.
- `ANTHROPIC_API_KEY`: `claude -p` prefers it to the user's login, which would bill them per use
  without saying. It is left out when the user is logged in; when it is all there is, it is used and
  start-up says so. With `ANTHROPIC_BASE_URL` set the environment is left as it is.
- A second start finds the first (`~/.kibitzer/server.json`, checked against `/health`) and opens
  it, so two servers never share the same files. This includes the `npm run dev` one.
- Ctrl+C saves and closes the engines and Claude.

Checked with `npm run e2e:package` (install in an empty folder and an empty home, page, analysis,
chat without login, second start, Ctrl+C), with `npx` in a real terminal in the middle of an
analysis, and with one real Claude turn that moved the board while a false API key was set.

Not checked: a real API key, a separate user account, Linux and Windows. On Windows, a Claude Code
installed through npm (`claude.cmd`) is probably not found. Publishing to npm waits for the README
(step 5); `private` stays in package.json until then.

## Summary: who each mistake helped, and one lesson

Compared with another coach on a real game, ours got two things wrong: it said an advantage slipped
away with the move that gave it back, and blamed a move for a pawn that was already hanging. Now the
data says which player each mistake helped and which weaknesses were there before the move. The
summary also looks for a cause the mistakes share, ends with one lesson, and keeps the English piece
letters. Four real summaries (two games, Sonnet, 11-12 s each) had neither mistake.

## Step 4: the interface

- A move Claude recommends that was not played is a link too (`[[alt ply: move]]`): the board shows
  it with its continuation, and the move list says what it replaces.
- A mistake shows on the board: its mark on the piece, and an arrow with the better move.
- A pawn that reaches the last rank asks for the piece.
- The chat opens with the result and the moves that decided the game, from Stockfish alone, so it
  is there without waiting for Claude or having it installed. Below, questions to ask with a click;
  Claude answers them in the browser's language.
- New look: one near-black background, thin lines, one accent colour, a slate board. The moves have
  their own column between board and chat. What Claude did on the board is one quiet line.
- Left out: themes, mobile, sounds.

Looked at in a browser with invented games: a suggested question answered by real Claude (in
English), a recommended move opened from the answer, promotion, and the games screen without a
username.

After the author's review: the games screen opens with the last game as it was left on the board,
how it ended and the recent form (newcomers see what a kibitzer is); won and lost are said in
colour; and buttons are compact with 6px corners, as in T3 Code, with no pills. Checked in headless
Chrome with an invented chess.com list.

Final logo: a knight in profile, collar up, with a half-closed eye that judges the move
(`assets/logo.svg`). The tab and the top bar use `src/web/favicon.svg`, the same drawing with a
larger eye.
