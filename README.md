<div align="center">

<img src="https://raw.githubusercontent.com/apmontes/kibitzer/main/assets/logo.svg" width="112" alt="">

# Kibitzer

**Ask where you lost the game. Claude knows all of it, and shows you on the board.**

</div>

![Asking why a move was a mistake: Claude plays the line out on the board, explains it, and one click shows the better move](https://raw.githubusercontent.com/apmontes/kibitzer/main/docs/images/demo.gif)

Kibitzer is an open source chess coach that runs on your computer. Stockfish analyses your games,
and the Claude you already pay for explains them. No API key, no credits, no other subscription.

- **Claude moves the board.** Ask why a move was bad and it goes to that position, draws the
  arrows and plays out the line.
- **Every move it mentions is a link**, including the ones you should have played. Click it and see it.
- **Stockfish provides the facts.** Claude gets the whole game with the engine's evaluations and
  asks for new ones when it needs them, instead of calculating from memory.
- **Try your own ideas.** Move the pieces, see the evaluation, ask about the position in front of you.
- **A rating for every game.** The list of your games says how each one ended, how well you played,
  from 0 to 10, and which ones you were winning: the ones to go through first.
- **Your chess.com games, with just your username.** From lichess or anywhere else, paste the PGN.

![Your games: the last one as it was left on the board, and the list from chess.com](https://raw.githubusercontent.com/apmontes/kibitzer/main/docs/images/games.png)

## Install

On macOS and Linux:

```sh
curl -fsSL https://apmontes.github.io/kibitzer/install.sh | sh
```

It opens in your browser. Type your chess.com username, or paste a game. Next time, click its icon
(on a Mac, in the Applications folder of your user or in Spotlight) or type `kibitzer`.

To turn it off, use the button at the top right. Opened from its icon, it also turns itself off five
minutes after you close its last tab.

[The script](site/public/install.sh) is short and never needs sudo. It installs Kibitzer in
`~/.local/share/kibitzer`, with its own Node.js if you do not have version 22 or later, adds the icon, and offers
to install [Claude Code](https://claude.com/claude-code) and log you in with your Claude
subscription. Without Claude Code you still get the board and the Stockfish analysis, but not the chat.

- **Update:** run the same line again.
- **Uninstall:** run it ending in `| sh -s -- --uninstall`. Your games stay in `~/.kibitzer`.

### Windows, or from the source code

With [Node.js](https://nodejs.org) 22 or later, and Claude Code for the chat:

```sh
git clone https://github.com/apmontes/kibitzer.git
cd kibitzer
npm install
npm run build
npm start
```

Kibitzer is developed on macOS. On Linux and Windows, the board and the analysis are tested with
every change, but nobody has tried the chat there yet: if you do, please
[say how it went](https://github.com/apmontes/kibitzer/issues).

## Questions

**Does it cost anything?** Kibitzer is free. The chat counts towards the usage limits of your
Claude plan, like anything else you do in Claude Code. If you are logged in and also have an
`ANTHROPIC_API_KEY` set, Kibitzer leaves the key out so you are not billed per use.

**What leaves my computer?** Your username goes to chess.com to get your games and the players'
pictures. When you use the chat, the game and your messages go to Claude. Nothing else: there is
no Kibitzer server and no account. Games, analysis and chats are saved in `~/.kibitzer`.

**What can Claude do on my computer?** Only use the board. Kibitzer starts Claude Code with its
own chess tools and nothing more: no terminal, no files, no web.

**Can it be wrong?** Yes. The evaluations are Stockfish's, but the words are Claude's, and
sometimes it misreads a position. That is why every move can be checked on the board.

**ChatGPT, or a local model?** Not yet. Codex, for ChatGPT plans, comes after the first release.

## Development

```sh
npm install
npm run dev      # http://127.0.0.1:5173, reloads as you edit
npm test
npm run typecheck
```

`npm run e2e:package` packs Kibitzer, installs it in an empty folder and tries it as a new user
would, and `npm run e2e:install` does the same with the installer. To release a version:
`npm version patch && git push --follow-tags`. The server (`src/server`) runs Stockfish and Claude Code and gives Claude the board through
MCP; the web app is in `src/web`. The landing page is in `site` (`npm run dev:site`). Plans and results of each phase are in [docs](https://github.com/apmontes/kibitzer/tree/main/docs).

## License

[GPL-3.0-or-later](LICENSE).

Kibitzer includes [Stockfish](https://stockfishchess.org/) 19, in the lite build of
[Stockfish.js](https://github.com/nmrugg/stockfish.js) (GPL-3.0; see
[vendor/stockfish](vendor/stockfish/README.md) for the exact version and its source code), and uses
lichess's [chessground](https://github.com/lichess-org/chessground) for the board (GPL-3.0).

Kibitzer is not affiliated with Anthropic, chess.com or lichess.
