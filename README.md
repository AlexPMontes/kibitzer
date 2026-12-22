# Kibitzer

An open source chess coach: review your own games with Stockfish, and chat about them with
the Claude you already pay for (through Claude Code), right on the board. No API key, no credits.

> Status: early prototype (Phase 0). Not usable yet.

## Development

Requirements: Node.js 22+ and [Claude Code](https://claude.com/claude-code) logged in with your
subscription.

```sh
npm install
npm run dev
```

Then open http://127.0.0.1:5173 and type your chess.com username to see your games, or paste a
game's PGN. Your games, chats and settings stay on your computer, in `~/.kibitzer`.

To run it as users will, on a single port and without Vite:

```sh
npm run build
npm start
```

`npm run e2e:package` packs it, installs it in an empty folder and tries it as a new user would.

If you have an `ANTHROPIC_API_KEY` in your environment and are logged in to Claude Code, Kibitzer
uses your login and leaves the key out, so the chat is not billed per use.

## License

[GPL-3.0-or-later](LICENSE).

Kibitzer includes [Stockfish](https://stockfishchess.org/) 19 (lite build of
[Stockfish.js](https://github.com/nmrugg/stockfish.js)), GPL-3.0. See
[vendor/stockfish](vendor/stockfish/README.md) for the exact version and its source code.
