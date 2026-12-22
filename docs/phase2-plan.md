# Phase 2 plan: launch

Goal: someone who is not the author runs `npx kibitzer`, types their chess.com username and is
reviewing one of their games within two minutes, with nothing to read but the README.

## Decisions

- chess.com only. lichess comes after Phase 2.
- The games list loads the last 50 games, with a "Load more" button. Games are only listed:
  Stockfish analyses a game when it is opened.
- The server fetches the games from chess.com's public API. The Claude process the app launches
  still has no network access, only the chess tools.
- Provisional logo: a knight in a detective's hat and coat looking through a magnifying glass
  (`assets/logo.svg`). To be improved in step 4.
- No demo video until the interface is polished and the logo is final.

## Steps (one or more commits each)

0. **Terms and name.** Check what Anthropic's terms say about a third-party app launching the
   user's own Claude Code with their subscription; the result can change the launch, so it goes
   first. Check that the `kibitzer` name is free on npm.
1. **Import from chess.com by username.** No account or token. The username is remembered, so the
   user's side is known in every game. Downloads are cached locally and requests go one at a time.
2. **Games list.** Opponent, time control, result, date and whether the game is analysed. Opening
   one goes straight to the analysis view. Pasting a PGN stays as a secondary option.
3. **One-command install.** The server serves the built web app on a single port; `npx kibitzer`
   starts it and opens the browser. Clear messages at start-up for the Node version, `claude`
   missing or not logged in, and a port in use. Tested on a clean user account.
4. **UI polish and logo.** The step most likely to grow: agree on a closed list with the author
   first (references: lichess, chess.com's Game Review). Includes the promotion dialog (moves
   always promote to a queen today), the final logo and a simplified version for the favicon.
5. **README and demo.** What it is, screenshot or GIF, `npx kibitzer`, requirements, privacy
   (what stays on the computer and what goes to Claude and chess.com), licence. Then the video.
6. **Try it with 2 or 3 people before announcing it.** They get only the README. Before that, the
   server logs the analysis speed, so a report of "it is slow" comes with a number.

## Out of scope for Phase 2

lichess, accuracy percentage, threats in the board facts (depends on what the claims log shows),
Codex, API key and Ollama, puzzles.
